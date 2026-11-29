import { spawnSync } from 'node:child_process';
import { isStagingPreview } from './deployment-target.mjs';

const config = isStagingPreview() ? 'production,staging' : 'production';
const result = spawnSync(process.execPath, ['node_modules/@angular/cli/bin/ng.js', 'build', '--configuration', config], {
  stdio: 'inherit',
});
process.exitCode = result.status ?? 1;
