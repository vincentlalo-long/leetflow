import assert from "node:assert/strict";
import test from "node:test";
import {
  buildImportedProblem,
  buildProblemCatalog,
  fetchSubmissionPages,
  pickLatestAccepted,
  runBackfill,
  toIsoTimestamp
} from "../extension/backfill.js";

function submission(overrides = {}) {
  return {
    id: "1",
    title: "Two Sum",
    titleSlug: "two-sum",
    lang: "cpp",
    statusDisplay: "Accepted",
    timestamp: "1700000000",
    isPending: false,
    ...overrides
  };
}

function backfillGraphql() {
  const details = {
    10: "cpp latest",
    11: "cpp older",
    12: "python code",
    13: "java code"
  };
  const calls = [];
  const graphql = async (query, variables = {}) => {
    calls.push({ query, variables });
    if (query.includes("userStatus")) {
      return { userStatus: { isSignedIn: true, username: "solver" } };
    }
    if (query.includes("problemsetQuestionList")) {
      return {
        problemsetQuestionList: {
          total: 2,
          questions: [
            {
              frontendQuestionId: "1",
              title: "Two Sum",
              titleSlug: "two-sum",
              difficulty: "Easy",
              topicTags: [{ name: "Array" }]
            },
            {
              frontendQuestionId: "2",
              title: "Add Two Numbers",
              titleSlug: "add-two-numbers",
              difficulty: "Medium",
              topicTags: [{ name: "Linked List" }]
            }
          ]
        }
      };
    }
    if (query.includes("submissionList")) {
      if (variables.offset === 0) {
        return {
          submissionList: {
            lastKey: "page-2",
            hasNext: true,
            submissions: [
              submission({ id: "10", timestamp: "1700000000" }),
              submission({ id: "11", timestamp: "1600000000" }),
              submission({ id: "12", lang: "python3", timestamp: "1500000000" })
            ]
          }
        };
      }
      return {
        submissionList: {
          lastKey: "page-3",
          hasNext: false,
          submissions: [
            submission({
              id: "13",
              title: "Add Two Numbers",
              titleSlug: "add-two-numbers",
              lang: "java",
              timestamp: "1400000000"
            }),
            submission({
              id: "14",
              title: "Add Two Numbers",
              titleSlug: "add-two-numbers",
              lang: "java",
              statusDisplay: "Wrong Answer",
              timestamp: "1300000000"
            })
          ]
        }
      };
    }
    if (query.includes("submissionDetails")) {
      return {
        submissionDetails: {
          code: details[variables.submissionId] || "",
          lang: { name: "C++", verboseName: "C++" },
          timestamp: "1"
        }
      };
    }
    throw new Error(`Unexpected query: ${query.slice(0, 40)}`);
  };
  return { graphql, calls };
}

test("pickLatestAccepted keeps the newest accepted attempt per problem and language", () => {
  const picked = pickLatestAccepted([
    submission({ id: "1", timestamp: "200" }),
    submission({ id: "2", timestamp: "100" }),
    submission({ id: "3", lang: "python3", timestamp: "150" }),
    submission({ id: "4", lang: "python3", statusDisplay: "Wrong Answer", timestamp: "300" }),
    submission({
      id: "5",
      titleSlug: "add-two-numbers",
      timestamp: "90"
    })
  ]);

  assert.deepEqual(picked.map((item) => item.id), ["1", "3", "5"]);
});

test("pickLatestAccepted can keep only one solution per problem", () => {
  const picked = pickLatestAccepted(
    [
      submission({ id: "1", timestamp: "200" }),
      submission({ id: "2", lang: "python3", timestamp: "150" }),
      submission({ id: "3", titleSlug: "add-two-numbers", timestamp: "90" })
    ],
    { perLanguage: false }
  );

  assert.deepEqual(picked.map((item) => item.id), ["1", "3"]);
});

test("toIsoTimestamp converts LeetCode seconds and millisecond values", () => {
  const expected = new Date(1700000000000).toISOString();
  assert.equal(toIsoTimestamp("1700000000"), expected);
  assert.equal(toIsoTimestamp(1700000000000), expected);
  assert.equal(toIsoTimestamp(""), "");
  assert.equal(toIsoTimestamp("not-a-date"), "");
});

test("buildImportedProblem merges catalog metadata and submission code", () => {
  const problem = buildImportedProblem(
    submission({ timestamp: "1700000000" }),
    { code: "int main() {}" },
    { number: "1", title: "Two Sum", difficulty: "Easy", tags: ["Array"] },
    "leetcode.com"
  );

  assert.equal(problem.number, "1");
  assert.equal(problem.title, "Two Sum");
  assert.equal(problem.url, "https://leetcode.com/problems/two-sum/");
  assert.equal(problem.difficulty, "Easy");
  assert.deepEqual(problem.tags, ["Array"]);
  assert.equal(problem.language, "cpp");
  assert.equal(problem.code, "int main() {}");
  assert.equal(problem.acceptedAt, new Date(1700000000000).toISOString());
});

test("fetchSubmissionPages follows hasNext and lastKey", async () => {
  const { graphql } = backfillGraphql();
  const pages = [];
  const submissions = await fetchSubmissionPages(graphql, {
    onPage: (count) => pages.push(count)
  });

  assert.deepEqual(
    submissions.map((item) => item.id),
    ["10", "11", "12", "13", "14"]
  );
  assert.deepEqual(pages, [3, 5]);
});

test("buildProblemCatalog maps slugs to frontend ids and tags", async () => {
  const { graphql } = backfillGraphql();
  const catalog = await buildProblemCatalog(graphql, {});

  assert.equal(catalog.get("two-sum").number, "1");
  assert.equal(catalog.get("two-sum").difficulty, "Easy");
  assert.deepEqual(catalog.get("add-two-numbers").tags, ["Linked List"]);
});

test("runBackfill collects the latest accepted code per language", async () => {
  const { graphql } = backfillGraphql();
  const result = await runBackfill({
    graphql,
    host: "leetcode.com",
    pacingMs: 0,
    maxItems: 100
  });

  assert.equal(result.total, 3);
  assert.equal(result.skipped, 0);
  assert.deepEqual(
    result.problems.map((problem) => problem.code),
    ["cpp latest", "python code", "java code"]
  );
  assert.deepEqual(
    result.problems.map((problem) => problem.number),
    ["1", "1", "2"]
  );
  assert.equal(result.username, "solver");
});

test("runBackfill respects maxItems", async () => {
  const { graphql } = backfillGraphql();
  const result = await runBackfill({ graphql, pacingMs: 0, maxItems: 2 });

  assert.equal(result.total, 2);
  assert.equal(result.problems.length, 2);
});

test("runBackfill skips submissions without code", async () => {
  const { graphql: base } = backfillGraphql();
  const graphql = async (query, variables) => {
    if (query.includes("submissionDetails") && variables.submissionId === 10) {
      return { submissionDetails: { code: "", timestamp: "1" } };
    }
    return base(query, variables);
  };

  const result = await runBackfill({ graphql, pacingMs: 0 });

  assert.equal(result.problems.length, 2);
  assert.equal(result.skipped, 1);
  assert.match(result.errors[0], /no code/i);
});

test("runBackfill stops when the signal is aborted", async () => {
  const { graphql } = backfillGraphql();
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    runBackfill({ graphql, signal: controller.signal, pacingMs: 0 }),
    (error) => error.name === "AbortError"
  );
});

test("runBackfill requires a signed-in LeetCode session", async () => {
  const graphql = async () => ({ userStatus: { isSignedIn: false } });

  await assert.rejects(
    runBackfill({ graphql, pacingMs: 0 }),
    /sign in to LeetCode/i
  );
});
