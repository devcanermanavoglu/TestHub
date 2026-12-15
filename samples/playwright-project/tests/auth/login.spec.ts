import { test, expect } from '../../fixtures/auth.fixture';
import { credentials } from '../../helpers/env';

test.describe('Login', () => {
  test('Successful login @smoke', async ({ loginPage, usersPage }) => {
    await loginPage.goto();
    await loginPage.login(credentials.username, credentials.password);
    await usersPage.expectLoaded();
  });

  test('Invalid password', async ({ loginPage, page }) => {
    await loginPage.goto();
    await loginPage.login(credentials.username, 'wrong-password');
    await expect(loginPage.formError()).toHaveText('Invalid email or password');
    await expect(page).toHaveURL(/\/login/);
  });

  test('Logout', async ({ loggedIn, page }) => {
    await expect(loggedIn.row('Ada Lovelace')).toBeVisible();
    await page.getByRole('link', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});
