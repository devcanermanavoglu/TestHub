// Single-file upload example (no page objects). Drag & drop this file into the Test Explorer.
import { test, expect } from '@playwright/test';

const BASE = process.env.BASE_URL ?? 'http://localhost:4000';

test('Successful login', async ({ page }) => {
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Email').fill(process.env.USERNAME ?? 'admin@demo.local');
  await page.getByLabel('Password').fill(process.env.PASSWORD ?? 'demo123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/users/);
});

test('Invalid password', async ({ page }) => {
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Email').fill('admin@demo.local');
  await page.getByLabel('Password').fill('nope');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#form-error')).toBeVisible();
});

test('Empty email validation', async ({ page }) => {
  await page.goto(`${BASE}/login`);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#email-error')).toHaveText('Email is required');
});

test('Logout', async ({ page }) => {
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Email').fill('admin@demo.local');
  await page.getByLabel('Password').fill('demo123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login/);
});
