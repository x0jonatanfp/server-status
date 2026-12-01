export interface WebsiteStatus {
  label: string;
  url: string;
  up: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
}
