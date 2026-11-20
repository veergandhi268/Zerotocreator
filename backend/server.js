/**
 * Zero-Dependency Cashfree Payment Server (Node.js built-in)
 * ============================================================
 * Runs natively on Node 18+ with built-in http and fetch.
 * No npm install required!
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

// Load .env manually without dotenv dependency
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf-8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx !== -1) {
        const key = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim();
        process.env[key] = val;
      }
    }
  }
}
loadEnv();

const PORT = parseInt(process.env.PORT, 10) || 3000;
const CF_ENV = process.env.CF_ENV === 'production' ? 'production' : 'sandbox';
const CF_BASE_URL = CF_ENV === 'production'
  ? 'https://api.cashfree.com/pg'
  : 'https://sandbox.cashfree.com/pg';

const CF_APP_ID = process.env.CASHFREE_APP_ID || '';
const CF_SECRET_KEY = process.env.CASHFREE_SECRET_KEY || '';
const CF_API_VERSION = '2023-08-01';

const STATIC_ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.js': 'application/javascript; charset=UTF-8',
  '.json': 'application/json; charset=UTF-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // 1. Create Order endpoint
  if (pathname === '/api/create-order' && req.method === 'POST') {
    let bodyStr = '';
    req.on('data', chunk => { bodyStr += chunk; });
    req.on('end', async () => {
      try {
        const body = JSON.parse(bodyStr || '{}');
        const {
          amount = 149,
          currency = 'INR',
          customer_name,
          customer_email,
          customer_phone,
          order_note,
          return_url
        } = body;

        if (!customer_name || !customer_email || !customer_phone) {
          return sendJson(res, 400, { message: 'Customer name, email, and 10-digit phone number are required.' });
        }

        if (!CF_APP_ID || !CF_SECRET_KEY || CF_APP_ID === 'your_app_id_here') {
          return sendJson(res, 500, {
            message: 'Cashfree API keys are not configured yet in backend/.env file.'
          });
        }

        const orderId = 'EBOOK_' + Date.now() + '_' + randomUUID().slice(0, 4).toUpperCase();

        const siteUrl = process.env.SITE_URL || `http://localhost:${PORT}`;
        const finalReturnUrl = return_url || `${siteUrl}/thank-you.html?order_id={order_id}`;

        const cfPayload = {
          order_id: orderId,
          order_amount: Number(amount) || 149,
          order_currency: currency,
          order_note: order_note || 'AI Money eBook (25 Proven Ideas)',
          customer_details: {
            customer_id: 'CUST_' + Date.now(),
            customer_name: customer_name,
            customer_email: customer_email,
            customer_phone: customer_phone,
          },
          order_meta: {
            return_url: finalReturnUrl
          }
        };

        const cfRes = await fetch(`${CF_BASE_URL}/orders`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-version': CF_API_VERSION,
            'x-client-id': CF_APP_ID,
            'x-client-secret': CF_SECRET_KEY
          },
          body: JSON.stringify(cfPayload)
        });

        const cfData = await cfRes.json();

        if (!cfRes.ok) {
          console.error('[Cashfree API Error]:', cfData);
          return sendJson(res, cfRes.status, {
            message: cfData.message || 'Failed to create Cashfree order'
          });
        }

        return sendJson(res, 200, {
          order_id: cfData.order_id,
          payment_session_id: cfData.payment_session_id
        });

      } catch (err) {
        console.error('[Server Error]:', err);
        return sendJson(res, 500, { message: err.message || 'Internal server error' });
      }
    });
    return;
  }

  // 2. Verify Order endpoint
  if (pathname === '/api/verify-payment' && req.method === 'GET') {
    const order_id = parsedUrl.searchParams.get('order_id');
    if (!order_id) {
      return sendJson(res, 400, { message: 'order_id parameter is required' });
    }

    try {
      const cfRes = await fetch(`${CF_BASE_URL}/orders/${encodeURIComponent(order_id)}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'x-api-version': CF_API_VERSION,
          'x-client-id': CF_APP_ID,
          'x-client-secret': CF_SECRET_KEY
        }
      });

      const cfData = await cfRes.json();
      if (!cfRes.ok) {
        return sendJson(res, cfRes.status, { message: 'Could not fetch order', success: false });
      }

      return sendJson(res, 200, {
        success: true,
        status: cfData.order_status,
        order_id: cfData.order_id,
        amount: cfData.order_amount,
        customer_email: cfData.customer_details?.customer_email
      });
    } catch (err) {
      return sendJson(res, 500, { message: err.message, success: false });
    }
  }

  // 3. Static File Serving
  let filePath = path.join(STATIC_ROOT, pathname === '/' ? 'index.html' : pathname);
  
  // Prevent directory traversal
  if (!filePath.startsWith(STATIC_ROOT)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('404 Not Found');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`🚀 Cashfree E-Book Server is LIVE!`);
  console.log(`👉 Landing Page: http://localhost:${PORT}/index.html`);
  console.log(`👉 Mode:         ${CF_ENV.toUpperCase()} (${CF_BASE_URL})`);
  console.log(`👉 API keys:     ${CF_APP_ID ? 'Configured' : 'NOT CONFIGURED YET (Check .env)'}`);
  console.log(`======================================================\n`);
});
