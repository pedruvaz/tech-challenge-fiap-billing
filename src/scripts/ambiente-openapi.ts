// Importado primeiro por gerar-openapi.ts: o AppModule decide banco e fila no
// momento em que é importado, então o ambiente precisa estar pronto antes.
process.env.MESSAGING_DRIVER = 'memory';
process.env.LOG_LEVEL = 'silent';
process.env.OTEL_SDK_DISABLED = 'true';
process.env.NODE_ENV = 'development';
delete process.env.DATABASE_URL;
delete process.env.MERCADO_PAGO_ACCESS_TOKEN;
delete process.env.RESEND_API_KEY;
