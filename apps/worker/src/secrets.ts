import { cipher, prisma } from './context';

/** Decrypts environment variables for a run. Only ever called inside the worker, right before sandbox start. */
export async function loadEnvironment(environmentId: string | null) {
  if (!environmentId) return { vars: {} as Record<string, string>, secrets: [] as string[] };
  const rows = await prisma.environmentVariable.findMany({ where: { environmentId } });
  const vars: Record<string, string> = {};
  const secrets: string[] = [];
  for (const r of rows) {
    const value = r.isSecret && r.encryptedValue ? cipher.decrypt(r.encryptedValue) : (r.value ?? '');
    vars[r.key] = value;
    if (r.isSecret && value) secrets.push(value);
  }
  return { vars, secrets };
}
