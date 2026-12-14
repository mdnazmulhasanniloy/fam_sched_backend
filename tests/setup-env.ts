process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789abcdef';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789abcdef';
process.env.NODE_ENV = 'test';

// Node 25+ removed buffer.SlowBuffer, which jsonwebtoken's dependency
// (buffer-equal-constant-time) still reads. Production runs Node 22 (see
// Dockerfile and package.json "engines"); this shim only lets the unit tests
// run on a newer local Node.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bufferModule = require('buffer');
if (!bufferModule.SlowBuffer) bufferModule.SlowBuffer = bufferModule.Buffer;
