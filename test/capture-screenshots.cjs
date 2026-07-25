const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const baseURL = process.env.SCREENSHOT_URL || 'http://127.0.0.1:18082';
const setupURL = process.env.SCREENSHOT_SETUP_URL || 'http://127.0.0.1:18083';
const pin = process.env.SCREENSHOT_PIN;
const output = path.resolve(__dirname, '..', 'screenshots');
if (!pin) throw new Error('SCREENSHOT_PIN is required');

const demoInfo = {
  hostname: 'demo-vds', uptime: '12d 4h', kernel: '6.8.0-generic', cpu: 'AMD EPYC Demo', cpu_pct: 37,
  cores: 4, load: '0.42 0.31 0.27', mem_total: '8G', mem_used: '3.1G', mem_pct: 39,
  disk: '28G / 80G (35%)', disk_pct: 35, sessions: ['opencode', 'api-dev', 'release'],
  docker: ['api', 'postgres'], fail2ban: '14', ufw: 5, lynis: '82',
};

async function login(page) {
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.locator('#pin-code').fill(pin);
  await page.getByRole('button', { name: /Продолжить/ }).click();
  await page.waitForLoadState('networkidle');
}

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });

  const loginContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const loginPage = await loginContext.newPage();
  await loginPage.goto(baseURL, { waitUntil: 'networkidle' });
  await loginPage.waitForTimeout(500);
  const pinInput = loginPage.locator('#pin-code');
  await pinInput.waitFor({ state: 'visible', timeout: 5000 });
  await pinInput.click();
  await pinInput.pressSequentially(pin, { delay: 80 });
  await loginPage.waitForTimeout(400);
  await loginPage.locator('.pin-display .filled').first().waitFor({ state: 'visible', timeout: 2000 });
  await loginPage.screenshot({ path: path.join(output, 'login.png'), fullPage: true });
  await loginContext.close();

  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const desktopPage = await desktop.newPage();
  await desktopPage.route('**/api/info', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(demoInfo) }));
  await desktopPage.route('**/api/vds', (route) => route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ servers: [] }) }) : route.continue());
  await login(desktopPage);
  await desktopPage.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true });
  await desktopPage.getByRole('button', { name: /Добавить VDS/ }).first().click();
  await desktopPage.screenshot({ path: path.join(output, 'vds-dialog.png'), fullPage: true });
  await desktop.close();

  const setup = await browser.newContext({ viewport: { width: 1120, height: 900 }, deviceScaleFactor: 1 });
  const setupPage = await setup.newPage();
  await setupPage.goto(setupURL, { waitUntil: 'networkidle' });
  await setupPage.screenshot({ path: path.join(output, 'setup.png'), fullPage: true });
  await setup.close();
  await browser.close();
})().catch((error) => { console.error(error); process.exit(1); });
