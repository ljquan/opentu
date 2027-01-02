import { test } from '../fixtures/test-base';

test('console gate runs even when no fixture is explicitly requested', async ({
  page,
}) => {
  test.fail(
    true,
    'The automatic fixture must reject a controlled console error'
  );
  await page.evaluate(() => console.error('console-gate-test'));
});

test('console gate retains actual Error messages across browsers', async ({
  page,
  consoleLogs,
}) => {
  consoleLogs.expectedErrors.push(
    /^console-gate-detail Error: benign-detail\n/
  );
  await page.evaluate(() =>
    console.error('console-gate-detail', new Error('benign-detail'))
  );
});
