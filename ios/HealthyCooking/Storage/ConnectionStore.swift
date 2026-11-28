import Foundation
import Security

/// The API connection: base URL plus bearer token. Stored together in the
/// Keychain (never UserDefaults), unlike the web /app pages' localStorage.
struct ConnectionSettings: Codable, Equatable, Sendable {
    var baseURLString: String
    var token: String

    /// A usable base URL: https only, so the token never travels in clear text.
    var baseURL: URL? {
        let trimmed = baseURLString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed), url.scheme == "https", url.host() != nil else { return nil }
        return url
    }

    var isComplete: Bool { baseURL != nil && !token.trimmingCharacters(in: .whitespaces).isEmpty }
}

enum KeychainError: LocalizedError {
    case unexpectedStatus(OSStatus)

    var errorDescription: String? {
        switch self {
        case let .unexpectedStatus(status):
            "Keychain error \(status): \(SecCopyErrorMessageString(status, nil) as String? ?? "unknown")"
        }
    }
}

/// Reads and writes `ConnectionSettings` as one generic-password item in the
/// Keychain group shared by the app and the widget (see the entitlements in
/// project.yml), so the widget can call /today with the same token.
struct ConnectionStore: Sendable {
    var service = "com.thedigitalwell.HealthyCooking"
    var account = "api-connection"

    /// "<TeamID>.com.thedigitalwell.HealthyCooking.shared". The team prefix
    /// comes from Info.plist (`AppIdentifierPrefix`, filled at build time).
    static var sharedAccessGroup: String? {
        guard let prefix = Bundle.main.object(forInfoDictionaryKey: "AppIdentifierPrefix") as? String,
              !prefix.isEmpty else { return nil }
        return prefix + "com.thedigitalwell.HealthyCooking.shared"
    }

    private var baseQuery: [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let group = Self.sharedAccessGroup {
            query[kSecAttrAccessGroup as String] = group
        }
        return query
    }

    func load() throws -> ConnectionSettings? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else {
            throw KeychainError.unexpectedStatus(status)
        }
        return try JSONDecoder().decode(ConnectionSettings.self, from: data)
    }

    func save(_ settings: ConnectionSettings) throws {
        let data = try JSONEncoder().encode(settings)
        let update: [String: Any] = [kSecValueData as String: data]
        let status = SecItemUpdate(baseQuery as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var add = baseQuery
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            let addStatus = SecItemAdd(add as CFDictionary, nil)
            guard addStatus == errSecSuccess else { throw KeychainError.unexpectedStatus(addStatus) }
        } else if status != errSecSuccess {
            throw KeychainError.unexpectedStatus(status)
        }
    }

    func clear() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainError.unexpectedStatus(status)
        }
    }
}
