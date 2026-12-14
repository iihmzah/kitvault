'use strict';

// npm start: production mode - Express serves the built client and the API on
// https://localhost:8443 (run `npm run build` first). NODE_ENV is set here so the command
// works the same in Windows cmd, PowerShell and bash.
process.env.NODE_ENV = 'production';
require('../server/src/server.js').main();
