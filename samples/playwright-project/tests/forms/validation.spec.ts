import { test, expect } from '../../fixtures/auth.fixture';

test.describe('Form validation', () => {
  test('Empty email validation', async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.login('', 'anything');
    await expect(loginPage.emailError()).toHaveText('Email is required');
  });

  test('Invalid email format', async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.login('not-an-email', 'x');
    await expect(loginPage.emailError()).toHaveText('Enter a valid email');
  });

  // Intentionally failing: used to demonstrate failure reports, screenshots, traces and "rerun failed".
  test('Intentionally failed test @demo-failure', async ({ loginPage, page }) => {
    await loginPage.goto();
    await loginPage.login('', '');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible({ timeout: 2000 });
  });
});
