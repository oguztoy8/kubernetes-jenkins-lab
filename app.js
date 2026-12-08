const http = require('node:http');

const VERSION = '1.0.0';

function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');

  if (req.url === '/health') {
    return res.end(JSON.stringify({ status: 'UP' }));
  }
  if (req.url === '/') {
    return res.end(JSON.stringify({ message: 'Jenkins CI/CD Pipeline Basarili!', version: VERSION }));
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: 'Not Found' }));
}

const server = http.createServer(handler);

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  server.listen(PORT, () => console.log(`App listening on ${PORT}`));
}

module.exports = { server };
