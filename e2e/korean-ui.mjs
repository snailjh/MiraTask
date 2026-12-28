// Existing browser scenarios exercise Korean copy. New language scenarios explicitly override this default.
import { chromium } from 'playwright-core';
const launch = chromium.launch.bind(chromium);
chromium.launch = async (...args) => {
 const browser = await launch(...args);
 const newContext = browser.newContext.bind(browser);
 browser.newContext = (options = {}) => newContext({ locale: 'ko-KR', ...options });
 return browser;
};
