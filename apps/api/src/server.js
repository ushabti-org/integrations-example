import { createServer } from 'node:http';
import { handle } from './http/router.js';
import { ensureDefaults } from './services/orgs.js';

// 3000 is a common default for other local services — stay off it so we never
// accidentally address something we didn't mean to.
const PORT = process.env.PORT || 4000;

// Seed the default organizations on first run so the selector is never empty.
const orgs = ensureDefaults();

createServer(handle).listen(PORT, () => {
  console.log(`Partner console → http://localhost:${PORT}`);
  console.log(`Organizations: ${orgs.map((o) => o.slug).join(', ')}`);
});
