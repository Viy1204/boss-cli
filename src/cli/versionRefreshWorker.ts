import { refreshPackageUpdateCache } from './version.js';

refreshPackageUpdateCache().catch(() => {
  process.exitCode = 1;
});
