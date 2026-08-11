// ===== OAuth 客户端元数据文档（CIMD）=====
// 设计与理由见 PROMPT/26_终端页.md §5。
//
// 规范（draft-ietf-oauth-client-id-metadata-document）允许把一个 https 地址当 client_id，
// 授权服务器自己来抓这份 JSON。静态站不用动态注册、也不用用户去后台建应用，这条路最省事。
//
// 为什么是 Function 而不是一个静态 json 文件：文档里的 client_id 必须与文档地址逐字相同，
// 而站点部署在哪个域名只有运行时才知道。写死域名换个环境就整个流程作废。

export function onRequest(context) {
  const url = new URL(context.request.url)
  const self = url.origin + url.pathname

  const doc = {
    client_id: self,
    client_name: 'Qu Phone 终端',
    client_uri: url.origin,
    logo_uri: url.origin + '/icon/icon_192.png',
    redirect_uris: [url.origin + '/auth/mcp-callback.html'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    // 公共客户端：令牌只在浏览器里，没有任何地方能安全保管 client_secret
    token_endpoint_auth_method: 'none',
    application_type: 'web'
  }

  return new Response(JSON.stringify(doc, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // 授权服务器会按 HTTP 缓存头缓存这份文档，给一个短缓存即可
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*'
    }
  })
}
