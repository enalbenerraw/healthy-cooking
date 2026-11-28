import Foundation

enum APIError: LocalizedError, Equatable {
    case invalidBaseURL
    case unauthorized
    case server(status: Int, message: String)
    case decoding(String)

    var errorDescription: String? {
        switch self {
        case .invalidBaseURL: "The API URL isn't a valid https address."
        case .unauthorized: "The API rejected the token (401). Check it in Connection."
        case let .server(status, message): "API error \(status): \(message)"
        case let .decoding(detail): "Unexpected response from the API: \(detail)"
        }
    }
}

/// Thin client over the healthy-cooking API. Every call carries the bearer
/// token; `/health` is the only unauthenticated route.
struct APIClient: Sendable {
    let settings: ConnectionSettings
    var session: URLSession = .shared

    func health() async throws -> HealthResponse {
        try await get("/health", authorized: false)
    }

    func today(test: Bool) async throws -> TodayResponse {
        try await get(test ? "/today?test=true" : "/today")
    }

    func prepare(transcript: String) async throws -> PrepareResponse {
        try await post("/prepare", body: ["transcript": transcript])
    }

    /// Appends rows to the Sheet. Never retried: /commit isn't idempotent, so
    /// a retry after a timeout could log the meal twice.
    func commit(rows: [MealRow], test: Bool) async throws -> CommitResponse {
        try await post("/commit", body: CommitRequest(rows: rows, test: test))
    }

    // MARK: Plumbing

    private func post<T: Decodable, Body: Encodable>(_ path: String, body: Body) async throws -> T {
        var request = URLRequest(url: try url(path))
        request.httpMethod = "POST"
        request.setValue("Bearer \(settings.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONCoding.encoder.encode(body)
        // Cold start + Haiku parse + serial FDC lookups can take a while.
        request.timeoutInterval = 90
        return try await send(request)
    }

    private func get<T: Decodable>(_ path: String, authorized: Bool = true) async throws -> T {
        var request = URLRequest(url: try url(path))
        request.httpMethod = "GET"
        if authorized {
            request.setValue("Bearer \(settings.token)", forHTTPHeaderField: "Authorization")
        }
        return try await send(request)
    }

    private func url(_ path: String) throws -> URL {
        guard let base = settings.baseURL, let url = URL(string: path, relativeTo: base) else {
            throw APIError.invalidBaseURL
        }
        return url
    }

    private func send<T: Decodable>(_ request: URLRequest) async throws -> T {
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw APIError.unauthorized }
        guard (200..<300).contains(status) else {
            let message = (try? JSONCoding.decoder.decode(APIErrorBody.self, from: data))?.error
                ?? HTTPURLResponse.localizedString(forStatusCode: status)
            throw APIError.server(status: status, message: message)
        }
        do {
            return try JSONCoding.decoder.decode(T.self, from: data)
        } catch {
            throw APIError.decoding(String(describing: error))
        }
    }
}
