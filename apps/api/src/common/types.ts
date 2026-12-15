export interface AuthUser {
  id: string;
  email: string;
  name: string;
  roleKey: string;
  permissions: Set<string>;
  sessionId: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
