// OpenAPI 3.0 description of the demo REST API (served at /api/openapi.json; /api/docs mimics a Swagger UI page).
const user = {
  type: 'object',
  required: ['id', 'name', 'email', 'role'],
  properties: { id: { type: 'integer', example: 1 }, name: { type: 'string' }, email: { type: 'string', format: 'email' }, role: { type: 'string', enum: ['admin', 'user'] } },
};
const userInput = {
  type: 'object',
  required: ['name', 'email'],
  properties: { name: { type: 'string', minLength: 1, maxLength: 80 }, email: { type: 'string', format: 'email' }, role: { type: 'string', enum: ['admin', 'user'], default: 'user' } },
};
const product = {
  type: 'object',
  required: ['id', 'name', 'price', 'stock'],
  properties: { id: { type: 'integer' }, name: { type: 'string' }, price: { type: 'number', minimum: 0 }, stock: { type: 'integer', minimum: 0 }, category: { type: 'string', enum: ['books', 'games', 'tools'] } },
};
const error = { type: 'object', properties: { error: { type: 'string' } } };
const ok = (schema, description = 'OK') => ({ description, content: { 'application/json': { schema } } });
const err = (d) => ok(error, d);
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };

module.exports = {
  openapi: '3.0.3',
  info: { title: 'TestHub Demo API', version: '1.1.0', description: 'In-memory demo API used by the TestHub samples (users, products, cart).' },
  servers: [{ url: 'http://demo:4000/api' }],
  tags: [{ name: 'Authentication' }, { name: 'Users' }, { name: 'Products' }, { name: 'Cart' }, { name: 'System' }],
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': { get: { tags: ['System'], summary: 'Health', security: [], responses: { 200: ok({ type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['ok'] } } }) } } },
    '/auth/login': {
      post: {
        tags: ['Authentication'],
        summary: 'Login',
        operationId: 'login',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email', example: 'admin@demo.local' }, password: { type: 'string', format: 'password', example: '{{PASSWORD}}' } } } } },
        },
        responses: { 200: ok({ type: 'object', required: ['token'], properties: { token: { type: 'string' }, user: { type: 'object', properties: { email: { type: 'string' } } } } }), 401: err('Invalid credentials') },
      },
    },
    '/auth/logout': { post: { tags: ['Authentication'], summary: 'Logout', responses: { 200: ok({ type: 'object', properties: { ok: { type: 'boolean' } } }) } } },
    '/users': {
      get: { tags: ['Users'], summary: 'List users', operationId: 'listUsers', responses: { 200: ok({ type: 'object', required: ['data', 'total'], properties: { data: { type: 'array', items: user }, total: { type: 'integer' } } }), 401: err('Unauthorized') } },
      post: { tags: ['Users'], summary: 'Create user', operationId: 'createUser', requestBody: { required: true, content: { 'application/json': { schema: userInput } } }, responses: { 201: ok(user, 'Created'), 409: err('Duplicate email'), 422: err('Validation error') } },
    },
    '/users/{id}': {
      parameters: [idParam],
      get: { tags: ['Users'], summary: 'Get user', operationId: 'getUser', responses: { 200: ok(user), 404: err('Not found') } },
      patch: { tags: ['Users'], summary: 'Update user', operationId: 'updateUser', requestBody: { content: { 'application/json': { schema: { ...userInput, required: [] } } } }, responses: { 200: ok(user), 404: err('Not found'), 422: err('Validation error') } },
      delete: { tags: ['Users'], summary: 'Delete user', operationId: 'deleteUser', responses: { 204: { description: 'Deleted' }, 404: err('Not found') } },
    },
    '/products': {
      get: {
        tags: ['Products'],
        summary: 'List products',
        operationId: 'listProducts',
        parameters: [{ name: 'category', in: 'query', schema: { type: 'string', enum: ['books', 'games', 'tools'] } }],
        responses: { 200: ok({ type: 'object', required: ['data'], properties: { data: { type: 'array', items: product } } }) },
      },
      post: {
        tags: ['Products'],
        summary: 'Create product',
        operationId: 'createProduct',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name', 'price'], properties: { name: { type: 'string', minLength: 2, maxLength: 60 }, price: { type: 'number', minimum: 0, maximum: 10000 }, stock: { type: 'integer', minimum: 0, maximum: 1000 }, category: { type: 'string', enum: ['books', 'games', 'tools'] } } } } } },
        responses: { 201: ok(product, 'Created'), 422: err('Validation error') },
      },
    },
    '/products/{id}': { parameters: [idParam], get: { tags: ['Products'], summary: 'Product detail', operationId: 'getProduct', responses: { 200: ok(product), 404: err('Not found') } } },
    '/cart': { get: { tags: ['Cart'], summary: 'View cart', operationId: 'viewCart', responses: { 200: ok({ type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { productId: { type: 'integer' }, quantity: { type: 'integer' } } } }, total: { type: 'number' } } }) } } },
    '/cart/items': {
      post: {
        tags: ['Cart'],
        summary: 'Add to cart',
        operationId: 'addToCart',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['productId', 'quantity'], properties: { productId: { type: 'integer', minimum: 1, example: 1 }, quantity: { type: 'integer', minimum: 1, maximum: 10 } } } } } },
        responses: { 201: ok({ type: 'object', properties: { items: { type: 'array', items: { type: 'object' } }, total: { type: 'number' } } }, 'Added'), 404: err('Unknown product'), 422: err('Validation error') },
      },
    },
  },
};
