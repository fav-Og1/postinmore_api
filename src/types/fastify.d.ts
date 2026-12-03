import "fastify";

declare module "fastify" {
  interface FastifyContextConfig {
    captureRawBody?: boolean;
  }

  interface FastifyRequest {
    rawBody?: Buffer;
  }
}
