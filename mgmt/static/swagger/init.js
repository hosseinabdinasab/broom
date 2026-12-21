// The API page: Swagger UI over this server's own OpenAPI document. Your sign-in cookie is sent with every call
// ("Try it out" acts as you), so there is nothing to authorize on the page itself.
window.ui = SwaggerUIBundle({
  url: '/api/openapi.json',
  dom_id: '#swagger-ui',
  deepLinking: true,
  docExpansion: 'none',
  filter: true,
  tryItOutEnabled: false,
  requestInterceptor: (req) => {
    req.credentials = 'same-origin';
    return req;
  },
});
