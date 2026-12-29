import Foundation

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// An HTTP reply for transports that need the status code and headers, such as conditional `/v1/config`.
/// The legacy `Transport` keeps returning only the body of a 200 response.
public struct PulsoResponse: Sendable {
  public let status: Int
  public let headers: [String: String]
  public let body: Data

  public init(status: Int = 200, headers: [String: String] = [:], body: Data = Data()) {
    self.status = status
    self.headers = headers
    self.body = body
  }

  public func header(_ name: String) -> String? {
    let target = name.lowercased()
    return headers.first { $0.key.lowercased() == target }?.value
  }
}

/// Sends one request and returns its status, headers and body. Used when a custom transport must expose
/// ETag or 304 responses, and by the default URLSession transport.
public typealias ResponseTransport = @Sendable (URLRequest) async throws -> PulsoResponse

/// Builds the legacy body-only transport and the response transport from the two init options.
/// `responseTransport` wins when both are given; a legacy custom transport is adapted so config still works.
func makeTransports(_ transport: Transport?, _ responseTransport: ResponseTransport?) -> (
  Transport, ResponseTransport
) {
  let reply: ResponseTransport
  if let custom = responseTransport {
    reply = custom
  } else if let legacy = transport {
    reply = { request in
      do {
        return PulsoResponse(status: 200, body: try await legacy(request))
      } catch let error as URLError {
        guard let status = error.userInfo["status"] as? Int else { throw error }
        var headers: [String: String] = [:]
        if let etag = error.userInfo["etag"] as? String { headers["ETag"] = etag }
        if let retry = error.userInfo["retryAfter"] { headers["Retry-After"] = String(describing: retry) }
        return PulsoResponse(status: status, headers: headers, body: Data())
      }
    }
  } else {
    reply = { request in
      let (data, response) = try await URLSession.shared.data(for: request)
      let http = response as? HTTPURLResponse
      var headers: [String: String] = [:]
      for (key, value) in http?.allHeaderFields ?? [:] {
        headers[String(describing: key)] = String(describing: value)
      }
      return PulsoResponse(status: http?.statusCode ?? 0, headers: headers, body: data)
    }
  }
  let send: Transport = { request in
    let response = try await reply(request)
    guard response.status == 200 else {
      var info: [String: Any] = ["status": response.status]
      info["retryAfter"] = response.header("retry-after")
      throw URLError(.badServerResponse, userInfo: info)
    }
    return response.body
  }
  return (send, reply)
}
