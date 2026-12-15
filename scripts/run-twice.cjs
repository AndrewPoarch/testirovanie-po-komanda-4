const { spawnSync } = require('node:child_process');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { platform, release, arch } = require('node:os');
const { resolve } = require('node:path');
const { chromium } = require('playwright');

const port = process.env.JUICE_SHOP_PORT ?? '3000';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  throw new Error('JUICE_SHOP_PORT должен быть числом от 1 до 65535');
}
const shop = `http://127.0.0.1:${port}`;

async function main() {
  const response = await fetch(shop, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Juice Shop ответил HTTP ${response.status}`);

  const browser = await chromium.launch();
  const chromiumVersion = browser.version();
  await browser.close();

  const root = resolve('test-results', `full-${new Date().toISOString().replaceAll(':', '-')}`);
  mkdirSync(root, { recursive: true });
  const results = [];
  for (const number of [1, 2]) {
    const folder = resolve(root, `run-${number}`);
    mkdirSync(folder);
    const jsonFile = resolve(folder, 'report.json');
    const args = ['test', '--trace=off', '--reporter=list,json,html', '--output', resolve(folder, 'attachments')];
    const execution = spawnSync(process.execPath, [require.resolve('@playwright/test/cli'), ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PLAYWRIGHT_JSON_OUTPUT_FILE: jsonFile,
        PLAYWRIGHT_HTML_OUTPUT_DIR: resolve(folder, 'html'),
        PLAYWRIGHT_HTML_OPEN: 'never',
      },
    });
    writeFileSync(resolve(folder, 'console.log'), (execution.stdout ?? '') + (execution.stderr ?? ''));
    if (execution.error) throw execution.error;
    const report = JSON.parse(readFileSync(jsonFile, 'utf8'));
    const result = {
      number,
      exitCode: execution.status,
      ...report.stats,
      failures: report.suites.flatMap(function failures(suite) {
        return [
          ...(suite.specs ?? []).flatMap(spec => spec.tests
            .filter(test => test.status === 'unexpected')
            .map(test => ({
              title: spec.title,
              errors: test.results.flatMap(run => run.errors.map(error => error.message)),
            }))),
          ...(suite.suites ?? []).flatMap(failures),
        ];
      }),
      runnerErrors: report.errors,
    };
    results.push(result);
    console.log(`Run ${number}: passed=${result.expected}, failed=${result.unexpected}, skipped=${result.skipped}, flaky=${result.flaky}`);
  }
  const summary = {
    command: 'npm run test:twice',
    node: process.version,
    os: `${platform()} ${release()} ${arch()}`,
    playwright: require('@playwright/test/package.json').version,
    chromium: chromiumVersion,
    target: shop,
    results,
  };
  writeFileSync(resolve(root, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(`Saved to ${root}`);
  if (results.some(run => run.exitCode !== 0 || run.skipped !== 0 || run.flaky !== 0)) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
