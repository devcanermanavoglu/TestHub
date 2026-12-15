// Values come from the TestHub environment (process.env); defaults match the bundled demo app.
export const credentials = {
  username: process.env.USERNAME ?? 'admin@demo.local',
  password: process.env.PASSWORD ?? 'demo123',
};

export const uniqueEmail = (prefix: string) => `${prefix}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@demo.local`;
