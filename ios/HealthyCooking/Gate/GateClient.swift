import CryptoKit
import DeviceCheck
import Foundation

/// The App Store app's parse path: `api.thedigitalwell.com`, a Cloudflare
/// Worker that lets a request through only from an App Attest key registered
/// by a genuine copy of this app, under a cap of 6 meals per device per
/// rolling day. Design and server checks: docs/app-gate.md.
actor GateClient {
    static let productionURL = URL(string: "https://api.thedigitalwell.com")!

    typealias Send = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    private let baseURL: URL
    private let attest: any AppAttestProviding
    private let keys: any AttestKeyStoring
    private let send: Send
    /// The last request in the queue. Requests run one at a time, because each
    /// assertion's counter must reach the gate higher than the one before.
    private var tail: Task<Void, Never>?

    init(
        baseURL: URL = productionURL,
        attest: any AppAttestProviding = DeviceAppAttest(),
        keys: any AttestKeyStoring = KeychainAttestKeyStore(),
        send: @escaping Send = { try await URLSession.shared.data(for: $0) }
    ) {
        self.baseURL = baseURL
        self.attest = attest
        self.keys = keys
        self.send = send
    }

    /// Parse a spoken or typed meal. Registers this device's key first if it
    /// has none, and re-registers once if the gate or iOS has lost the key.
    func parse(_ transcript: String) async throws -> PrepareResponse {
        let previous = tail
        let task = Task {
            _ = await previous?.result
            return try await parseNow(transcript)
        }
        tail = Task { _ = await task.result }
        return try await task.value
    }

    private func parseNow(_ transcript: String) async throws -> PrepareResponse {
        guard attest.isSupported else { throw GateError.unsupportedDevice }
        // These exact bytes are both sent and signed.
        let body = try JSONEncoder().encode(["transcript": transcript])
        do {
            return try await post(body, keyId: try await registeredKey())
        } catch GateError.unknownKey {
            try keys.clear()
        } catch let error as DCError where error.code == .invalidKey || error.code == .invalidInput {
            // The Keychain outlives a reinstall but the attest key does not, so a
            // stored key id can be unknown to iOS. It reports that as invalidKey,
            // or as invalidInput (TestFlight over a debug install, 2026-12-13);
            // our input is always a 32-byte hash, so either means: register anew.
            try keys.clear()
        }
        return try await post(body, keyId: try await registeredKey())
    }

    // MARK: Registration

    private func registeredKey() async throws -> String {
        if let keyId = try keys.load() { return keyId }
        let keyId = try await attest.generateKey()
        let challenge = try await fetchChallenge()
        let attestation = try await attest.attestKey(keyId, clientDataHash: Self.sha256(Data(challenge.utf8)))

        var request = URLRequest(url: baseURL.appending(path: "v1/attest"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode([
            "keyId": keyId,
            "attestation": attestation.base64EncodedString(),
            "challenge": challenge,
        ])
        let (data, status) = try await exchange(request)
        switch status {
        // 409: the gate already holds this key (an earlier reply was lost).
        case 204, 409:
            try keys.save(keyId)
            return keyId
        case 429: throw GateError.tooManyAttempts
        case 503: throw GateError.installsPaused
        default: throw GateError.server(status: status, message: Self.message(in: data))
        }
    }

    private func fetchChallenge() async throws -> String {
        let (data, status) = try await exchange(URLRequest(url: baseURL.appending(path: "v1/challenge")))
        guard status == 200, let reply = try? JSONDecoder().decode(ChallengeReply.self, from: data) else {
            throw GateError.server(status: status, message: Self.message(in: data))
        }
        return reply.challenge
    }

    // MARK: Parse

    private func post(_ body: Data, keyId: String) async throws -> PrepareResponse {
        let assertion = try await attest.generateAssertion(keyId, clientDataHash: Self.sha256(body))
        var request = URLRequest(url: baseURL.appending(path: "v1/parse"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(keyId, forHTTPHeaderField: "X-Key-Id")
        request.setValue(assertion.base64EncodedString(), forHTTPHeaderField: "X-Assertion")
        request.httpBody = body
        // A Cloud Run cold start plus the parse can take a while.
        request.timeoutInterval = 90

        let (data, response) = try await send(request)
        let http = response as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        switch status {
        case 200:
            do {
                var parsed = try JSONCoding.decoder.decode(PrepareResponse.self, from: data)
                parsed.parsesLeft = http?.value(forHTTPHeaderField: "X-Parses-Left").flatMap(Int.init)
                return parsed
            } catch {
                throw APIError.decoding(String(describing: error))
            }
        case 401:
            if Self.message(in: data) == "Unknown key" { throw GateError.unknownKey }
            throw GateError.rejected
        case 429:
            if let limit = try? JSONDecoder().decode(LimitReply.self, from: data), let retryAt = limit.retryAt {
                throw GateError.dailyLimit(until: Date(timeIntervalSince1970: retryAt / 1000))
            }
            throw GateError.tooManyAttempts
        case 503: throw GateError.atCapacity
        default: throw GateError.server(status: status, message: Self.message(in: data))
        }
    }

    // MARK: Plumbing

    private func exchange(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await send(request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }

    static func sha256(_ data: Data) -> Data { Data(SHA256.hash(data: data)) }

    private static func message(in data: Data) -> String {
        (try? JSONDecoder().decode(APIErrorBody.self, from: data))?.error ?? ""
    }

    private struct ChallengeReply: Decodable { var challenge: String }
    private struct LimitReply: Decodable { var retryAt: Double? }
}

enum GateError: LocalizedError, Equatable {
    case unsupportedDevice
    case unknownKey
    case rejected
    case dailyLimit(until: Date)
    case tooManyAttempts
    case atCapacity
    case installsPaused
    case server(status: Int, message: String)

    var errorDescription: String? {
        switch self {
        case .unsupportedDevice:
            "This device can't verify the app with Apple (App Attest), so meals can't be looked up here."
        case .unknownKey, .rejected:
            "Apple's check of this app didn't go through. Try again."
        case let .dailyLimit(until):
            "You've used today's 6 meal lookups. The next one frees up at \(until.formatted(date: .omitted, time: .shortened))."
        case .tooManyAttempts:
            "Too many requests from this network. Wait a minute and try again."
        case .atCapacity:
            "Meal lookups are at capacity for today. Try again tomorrow."
        case .installsPaused:
            "New installs are paused for today. Try again tomorrow."
        case let .server(status, message):
            message.isEmpty ? "The meal service returned an error (\(status))." : message
        }
    }
}
