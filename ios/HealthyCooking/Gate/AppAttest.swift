import DeviceCheck
import Foundation
import Security

/// Apple App Attest, behind a protocol so `GateClient` is testable off-device
/// (the simulator has no Secure Enclave key, so `isSupported` is false there).
protocol AppAttestProviding: Sendable {
    var isSupported: Bool { get }
    func generateKey() async throws -> String
    func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data
    func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data
}

struct DeviceAppAttest: AppAttestProviding {
    var isSupported: Bool { DCAppAttestService.shared.isSupported }

    func generateKey() async throws -> String {
        try await DCAppAttestService.shared.generateKey()
    }

    func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data {
        try await DCAppAttestService.shared.attestKey(keyId, clientDataHash: clientDataHash)
    }

    func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data {
        try await DCAppAttestService.shared.generateAssertion(keyId, clientDataHash: clientDataHash)
    }
}

/// Where the registered key id lives.
protocol AttestKeyStoring: Sendable {
    func load() throws -> String?
    func save(_ keyId: String) throws
    func clear() throws
}

/// The registered App Attest key id, in the Keychain. This-device-only: the
/// key itself never leaves the Secure Enclave, so a restored backup on another
/// phone must not carry an id whose key isn't there.
struct KeychainAttestKeyStore: AttestKeyStoring {
    var service = "com.thedigitalwell.HealthyCooking"
    var account = "app-attest-key-id"

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    func load() throws -> String? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw KeychainError.unexpectedStatus(status) }
        return String(decoding: data, as: UTF8.self)
    }

    func save(_ keyId: String) throws {
        try clear()
        var add = baseQuery
        add[kSecValueData as String] = Data(keyId.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(add as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError.unexpectedStatus(status) }
    }

    func clear() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError.unexpectedStatus(status) }
    }
}

#if DEBUG
/// One real attestation and assertion, for the gate's test fixture
/// (gate/test/fixtures). Uses a fresh key that is never registered, so it
/// spends nothing on the gate.
enum AttestFixture {
    static let body = Data(#"{"transcript":"two eggs and toast"}"#.utf8)

    static func capture(gateURL: URL = GateClient.productionURL) async throws -> Data {
        let attest = DeviceAppAttest()
        guard attest.isSupported else { throw GateError.unsupportedDevice }
        let (data, _) = try await URLSession.shared.data(from: gateURL.appending(path: "v1/challenge"))
        let challenge = try JSONDecoder().decode([String: String].self, from: data)["challenge"] ?? ""
        let keyId = try await attest.generateKey()
        let attestation = try await attest.attestKey(keyId, clientDataHash: GateClient.sha256(Data(challenge.utf8)))
        let assertion = try await attest.generateAssertion(keyId, clientDataHash: GateClient.sha256(body))
        let fixture: [String: String] = [
            "capturedAt": Date.now.ISO8601Format(),
            "challenge": challenge,
            "keyId": keyId,
            "attestation": attestation.base64EncodedString(),
            "body": String(decoding: body, as: UTF8.self),
            "assertion": assertion.base64EncodedString(),
        ]
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try encoder.encode(fixture)
    }
}
#endif
