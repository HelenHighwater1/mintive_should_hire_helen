import { readFileSync } from "node:fs";

export type GitHubIssue = {
  number: number; title: string; state: "open" | "closed"; labels: string[];
  author: string; created_at: string; body: string;
};

// The GitHub tools depend only on this interface. MockGitHub serves issues from a file; a real
// backend would call the REST API with a fine-grained token scoped to one throwaway repo.
export interface GitHubBackend {
  listIssues(opts: { state: "open" | "closed" | "all"; label?: string }): Promise<GitHubIssue[]>;
  getIssue(number: number): Promise<GitHubIssue | undefined>;
}

export class MockGitHub implements GitHubBackend {
  private issues: GitHubIssue[] = JSON.parse(readFileSync(new URL("../../../data/github/issues.json", import.meta.url), "utf8"));

  async listIssues({ state, label }: { state: "open" | "closed" | "all"; label?: string }) {
    return this.issues.filter((i) => (state === "all" || i.state === state) && (!label || i.labels.includes(label)));
  }

  async getIssue(number: number) {
    return this.issues.find((i) => i.number === number);
  }
}
