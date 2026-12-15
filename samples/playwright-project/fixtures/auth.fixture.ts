import { test as base } from '@playwright/test';
import { LoginPage } from '../pages/login.page';
import { UsersPage } from '../pages/users.page';
import { credentials } from '../helpers/env';

type Fixtures = { loginPage: LoginPage; usersPage: UsersPage; loggedIn: UsersPage };

export const test = base.extend<Fixtures>({
  loginPage: async ({ page }, use) => use(new LoginPage(page)),
  usersPage: async ({ page }, use) => use(new UsersPage(page)),
  loggedIn: async ({ page, loginPage, usersPage }, use) => {
    await loginPage.goto();
    await loginPage.login(credentials.username, credentials.password);
    await usersPage.expectLoaded();
    await use(usersPage);
  },
});
export { expect } from '@playwright/test';
