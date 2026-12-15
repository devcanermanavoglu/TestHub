import { expect, type Page } from '@playwright/test';

export class UsersPage {
  constructor(private readonly page: Page) {}

  async expectLoaded() {
    await expect(this.page).toHaveURL(/\/users/);
    await expect(this.page.getByRole('heading', { name: 'Users' })).toBeVisible();
  }

  row(name: string) {
    return this.page.getByTestId('user-row').filter({ hasText: name });
  }

  async create(name: string, email: string) {
    await this.page.getByLabel('Name').fill(name);
    await this.page.locator('#new-email').fill(email);
    await this.page.getByRole('button', { name: 'Create' }).click();
  }

  async rename(current: string, next: string) {
    await this.row(current).getByRole('link', { name: 'Edit' }).click();
    await this.page.getByLabel('Name').fill(next);
    await this.page.getByRole('button', { name: 'Save' }).click();
  }

  async remove(name: string) {
    await this.page.getByRole('button', { name: `Delete ${name}` }).click();
  }

  flash() {
    return this.page.getByRole('status');
  }
}
