export interface HttpClientOptions {
  baseUrl?: string;
  headers?: Record<string, string>;
}

class HttpClient {
  constructor(private readonly options: HttpClientOptions = {}) {}

  async get<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(this.buildUrl(path), {
      ...init,
      method: 'GET',
      headers: this.composeHeaders(init)
    });

    return this.handleResponse<T>(response);
  }

  async post<T>(path: string, body: unknown, init?: RequestInit): Promise<T> {
    const response = await fetch(this.buildUrl(path), {
      ...init,
      method: 'POST',
      body: JSON.stringify(body),
      headers: this.composeHeaders(init, { 'Content-Type': 'application/json' })
    });

    return this.handleResponse<T>(response);
  }

  private composeHeaders(init?: RequestInit, extra?: Record<string, string>): HeadersInit {
    return {
      ...this.options.headers,
      ...(init?.headers as Record<string, string>),
      ...(extra ?? {})
    };
  }

  private buildUrl(path: string): string {
    return this.options.baseUrl ? `${this.options.baseUrl}${path}` : path;
  }

  private async handleResponse<T>(response: Response): Promise<T> {
    if (!response.ok) {
      const error = await response.text();
      throw new Error(error || 'Falha ao realizar requisição HTTP');
    }
    return (await response.json()) as T;
  }
}

export const httpClient = new HttpClient();
