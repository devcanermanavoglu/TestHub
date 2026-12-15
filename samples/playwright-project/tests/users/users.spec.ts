import { test, expect } from '../../fixtures/auth.fixture';
import { uniqueEmail } from '../../helpers/env';
import people from '../../fixtures/users.json';

test.describe('User management', () => {
  test('Get users @smoke', async ({ loggedIn }) => {
    await expect(loggedIn.row('Ada Lovelace')).toBeVisible();
    await expect(loggedIn.row('Grace Hopper')).toBeVisible();
  });

  test('Create user', async ({ loggedIn }) => {
    const name = `${people[0]!.name} ${Date.now()}`;
    await loggedIn.create(name, uniqueEmail('kj'));
    await expect(loggedIn.flash()).toHaveText('User created');
    await expect(loggedIn.row(name)).toBeVisible();
  });

  test('Update user', async ({ loggedIn }) => {
    const name = `${people[1]!.name} ${Date.now()}`;
    await loggedIn.create(name, uniqueEmail('mh'));
    await test.step('rename', async () => {
      await loggedIn.rename(name, `${name} (edited)`);
    });
    await expect(loggedIn.flash()).toHaveText('User updated');
    await expect(loggedIn.row(`${name} (edited)`)).toBeVisible();
  });

  test('Delete user', async ({ loggedIn }) => {
    const name = `Temp ${Date.now()}`;
    await loggedIn.create(name, uniqueEmail('tmp'));
    await loggedIn.remove(name);
    await expect(loggedIn.flash()).toHaveText('User deleted');
    await expect(loggedIn.row(name)).toHaveCount(0);
  });
});
