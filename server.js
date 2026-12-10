// Entry file for hosting panels such as Hostinger (Entry file: server.js).
// It starts the API, which also serves the built React app from client/dist.
// Locally you can keep using `npm run dev:server` and `npm run dev:client`.
import('./server/src/index.js').catch((e) => {
  console.error(e);
  process.exit(1);
});
