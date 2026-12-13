import CryptoKit
import DeviceCheck
import Foundation
import Synchronization
import Testing
@testable import HealthyCooking

/// The gate protocol from the phone's side, against a scripted gate and a
/// fake App Attest (the simulator has no Secure Enclave key).
struct GateClientTests {
    final class FakeAttest: AppAttestProviding, @unchecked Sendable {
        let state = Mutex(State())
        struct State {
            var generated = 0
            var attested: [(keyId: String, hash: Data)] = []
            var asserted: [(keyId: String, hash: Data)] = []
            var failNextAssertion: DCError.Code?
        }
        var isSupported: Bool { true }

        func generateKey() async throws -> String {
            state.withLock { $0.generated += 1; return "key-\($0.generated)" }
        }

        func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data {
            state.withLock { $0.attested.append((keyId, clientDataHash)) }
            return Data("attestation-\(keyId)".utf8)
        }

        func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data {
            try state.withLock {
                if let code = $0.failNextAssertion {
                    $0.failNextAssertion = nil
                    throw DCError(code)
                }
                $0.asserted.append((keyId, clientDataHash))
            }
            return Data("assertion-\(keyId)".utf8)
        }
    }

    final class MemoryKeys: AttestKeyStoring, @unchecked Sendable {
        let key = Mutex<String?>(nil)
        func load() throws -> String? { key.withLock { $0 } }
        func save(_ keyId: String) throws { key.withLock { $0 = keyId } }
        func clear() throws { key.withLock { $0 = nil } }
    }

    /// Records requests and answers each path from a script.
    final class FakeGate: @unchecked Sendable {
        let requests = Mutex<[URLRequest]>([])
        let parseReplies = Mutex<[(Int, String, [String: String])]>([])
        let attestStatus = Mutex(204)

        func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
            requests.withLock { $0.append(request) }
            let path = request.url!.path()
            let (status, body, headers): (Int, String, [String: String]) = switch path {
            case "/v1/challenge": (200, #"{"challenge":"1765400000000.abc.def"}"#, [:])
            case "/v1/attest": (attestStatus.withLock { $0 }, "", [:])
            default: parseReplies.withLock { $0.isEmpty ? (500, "", [:]) : $0.removeFirst() }
            }
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!
            return (Data(body.utf8), response)
        }

        func paths() -> [String] { requests.withLock { $0.map { $0.url!.path() } } }
    }

    static let okParse = (200, #"{"rows":[],"misses":["tea"]}"#, ["X-Parses-Left": "5"])

    func client(_ attest: FakeAttest, _ keys: MemoryKeys, _ gate: FakeGate) -> GateClient {
        GateClient(baseURL: URL(string: "https://gate.test")!, attest: attest, keys: keys, send: gate.send)
    }

    @Test func registersOnceThenSignsTheExactBody() async throws {
        let (attest, keys, gate) = (FakeAttest(), MemoryKeys(), FakeGate())
        gate.parseReplies.withLock { $0 = [Self.okParse, Self.okParse] }
        let c = client(attest, keys, gate)

        let first = try await c.parse("a banana")
        _ = try await c.parse("an apple")

        #expect(first.misses == ["tea"])
        #expect(first.parsesLeft == 5)
        #expect(gate.paths() == ["/v1/challenge", "/v1/attest", "/v1/parse", "/v1/parse"])
        #expect(try keys.load() == "key-1")

        // Attestation hashes the challenge; each assertion hashes the bytes sent.
        let attested = attest.state.withLock { $0.attested }
        #expect(attested.map(\.hash) == [GateClient.sha256(Data("1765400000000.abc.def".utf8))])
        let parses = gate.requests.withLock { $0.filter { $0.url!.path() == "/v1/parse" } }
        let asserted = attest.state.withLock { $0.asserted }
        for (request, assertion) in zip(parses, asserted) {
            #expect(assertion.hash == GateClient.sha256(request.httpBody!))
            #expect(request.value(forHTTPHeaderField: "X-Key-Id") == "key-1")
            #expect(request.value(forHTTPHeaderField: "X-Assertion") == Data("assertion-key-1".utf8).base64EncodedString())
        }
    }

    @Test func sendsTheAttestationTheGateExpects() async throws {
        let (attest, keys, gate) = (FakeAttest(), MemoryKeys(), FakeGate())
        gate.parseReplies.withLock { $0 = [Self.okParse] }
        _ = try await client(attest, keys, gate).parse("x")
        let attestRequest = try #require(gate.requests.withLock { $0.first { $0.url!.path() == "/v1/attest" } })
        let body = try JSONDecoder().decode([String: String].self, from: attestRequest.httpBody!)
        #expect(body == [
            "keyId": "key-1",
            "attestation": Data("attestation-key-1".utf8).base64EncodedString(),
            "challenge": "1765400000000.abc.def",
        ])
    }

    @Test func reRegistersOnceWhenTheGateForgotTheKey() async throws {
        let (attest, keys, gate) = (FakeAttest(), MemoryKeys(), FakeGate())
        try keys.save("old-key")
        gate.parseReplies.withLock { $0 = [(401, #"{"error":"Unknown key"}"#, [:]), Self.okParse] }
        _ = try await client(attest, keys, gate).parse("x")
        #expect(gate.paths() == ["/v1/parse", "/v1/challenge", "/v1/attest", "/v1/parse"])
        #expect(try keys.load() == "key-1")
    }

    /// A reinstall keeps the Keychain but not the attest key: iOS answers the
    /// leftover key id with invalidInput (seen on TestFlight), or invalidKey.
    @Test(arguments: [DCError.Code.invalidKey, .invalidInput])
    func reRegistersWhenIOSNoLongerHasTheKey(_ code: DCError.Code) async throws {
        let (attest, keys, gate) = (FakeAttest(), MemoryKeys(), FakeGate())
        try keys.save("restored-key")
        attest.state.withLock { $0.failNextAssertion = code }
        gate.parseReplies.withLock { $0 = [Self.okParse] }
        _ = try await client(attest, keys, gate).parse("x")
        #expect(gate.paths() == ["/v1/challenge", "/v1/attest", "/v1/parse"])
        #expect(try keys.load() == "key-1")
    }

    @Test func dailyLimitSaysWhenTheNextLookupFreesUp() async throws {
        let (attest, keys, gate) = (FakeAttest(), MemoryKeys(), FakeGate())
        gate.parseReplies.withLock { $0 = [(429, #"{"error":"Daily meal limit reached","retryAt":1765400000000}"#, [:])] }
        await #expect(throws: GateError.dailyLimit(until: Date(timeIntervalSince1970: 1_765_400_000))) {
            try await client(attest, keys, gate).parse("x")
        }
    }

    @Test func aRejectedAttestationStoresNoKey() async throws {
        let (attest, keys, gate) = (FakeAttest(), MemoryKeys(), FakeGate())
        gate.attestStatus.withLock { $0 = 401 }
        await #expect(throws: GateError.self) { try await client(attest, keys, gate).parse("x") }
        #expect(try keys.load() == nil)
        #expect(!gate.paths().contains("/v1/parse"))
    }

    @Test func concurrentParsesReachTheGateOneAtATime() async throws {
        let (attest, keys, gate) = (FakeAttest(), MemoryKeys(), FakeGate())
        gate.parseReplies.withLock { $0 = [Self.okParse, Self.okParse, Self.okParse] }
        let c = client(attest, keys, gate)
        async let a = c.parse("a")
        async let b = c.parse("b")
        async let d = c.parse("c")
        _ = try await (a, b, d)
        // One registration, not three racing ones.
        #expect(attest.state.withLock { $0.generated } == 1)
        #expect(gate.paths().filter { $0 == "/v1/parse" }.count == 3)
    }
}
