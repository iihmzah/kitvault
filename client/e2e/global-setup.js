import { resetE2eDb } from './db.js';

// Fresh e2e database with the seed catalogue and the two README accounts before every run.
export default async function globalSetup() {
  await resetE2eDb();
}
