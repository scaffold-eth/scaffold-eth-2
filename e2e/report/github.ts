type PullRequest = {
  number: number;
  state: string;
  head: { sha: string; repo: { full_name: string } | null };
  base: { ref: string };
};
type Comment = { id: number; body?: string; user: { login: string } | null };

export type Job = { name: string; conclusion: string | null; run_attempt?: number };

const BOT = "github-actions[bot]";

export class GitHub {
  private readonly repository: string;
  private readonly token: string;
  private readonly request: typeof fetch;

  constructor(repository: string, token: string, request: typeof fetch = fetch) {
    this.repository = repository;
    this.token = token;
    this.request = request;
  }

  private async call<T>(method: string, pathname: string, body?: unknown): Promise<T> {
    const response = await this.request(`https://api.github.com/repos/${this.repository}${pathname}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${this.token}`,
        "x-github-api-version": "2022-11-28",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GitHub ${method} ${pathname} answered ${response.status}`);
    return (await response.json()) as T;
  }

  private async list<T>(pathname: string, key?: string): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const answer = await this.call<T[] | Record<string, T[]>>(
        "GET",
        `${pathname}${pathname.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
      );
      const batch = key === undefined ? (answer as T[]) : ((answer as Record<string, T[]>)[key] ?? []);
      items.push(...batch);
      if (batch.length < 100) return items;
    }
  }

  async openPullRequests(): Promise<number[]> {
    return (await this.list<PullRequest>("/pulls?state=open")).map(pull => pull.number);
  }

  async pullRequestHead(number: number): Promise<{ open: boolean; sha: string }> {
    const pull = await this.call<PullRequest>("GET", `/pulls/${number}`);
    return { open: pull.state === "open", sha: pull.head.sha };
  }

  runJobs(runId: number): Promise<Job[]> {
    return this.list<Job>(`/actions/runs/${runId}/jobs?filter=latest`, "jobs");
  }

  async findPullRequest(
    headRepository: string,
    branch: string,
    sha: string,
    base: string,
  ): Promise<number | undefined> {
    const owner = headRepository.split("/")[0];
    const head = encodeURIComponent(`${owner}:${branch}`);
    const pulls = await this.list<PullRequest>(`/pulls?state=open&head=${head}`);
    return pulls.find(
      pull => pull.head.sha === sha && pull.head.repo?.full_name === headRepository && pull.base.ref === base,
    )?.number;
  }

  async findComment(pullRequest: number, marker: string): Promise<{ id: number; body: string } | undefined> {
    const comments = await this.list<Comment>(`/issues/${pullRequest}/comments`);
    const found = comments.find(comment => comment.user?.login === BOT && comment.body?.includes(marker));
    return found && { id: found.id, body: found.body ?? "" };
  }

  async updateComment(id: number, body: string): Promise<void> {
    await this.call("PATCH", `/issues/comments/${id}`, { body });
  }

  async upsertComment(pullRequest: number, marker: string, body: string): Promise<void> {
    const existing = await this.findComment(pullRequest, marker);
    if (existing) await this.updateComment(existing.id, body);
    else await this.call("POST", `/issues/${pullRequest}/comments`, { body });
  }
}
