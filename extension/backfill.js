export const BACKFILL_HASH = "#leetflow-backfill";
export const DEFAULT_MAX_ITEMS = 100;
export const PAGE_SIZE = 20;
export const CATALOG_PAGE_SIZE = 100;
const MAX_SUBMISSION_PAGES = 200;
const MAX_CATALOG_PAGES = 80;

export const USER_STATUS_QUERY = `
  query leetflowUserStatus {
    userStatus {
      isSignedIn
      username
    }
  }
`;

export const CATALOG_QUERY = `
  query leetflowProblemCatalog($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
    problemsetQuestionList: questionList(
      categorySlug: $categorySlug
      limit: $limit
      skip: $skip
      filters: $filters
    ) {
      total: totalNum
      questions: data {
        frontendQuestionId: questionFrontendId
        title
        titleSlug
        difficulty
        topicTags { name }
      }
    }
  }
`;

export const SUBMISSION_LIST_QUERY = `
  query leetflowSubmissionList($offset: Int!, $limit: Int!, $lastKey: String, $questionSlug: String) {
    submissionList(offset: $offset, limit: $limit, lastKey: $lastKey, questionSlug: $questionSlug) {
      lastKey
      hasNext
      submissions {
        id
        title
        titleSlug
        statusDisplay
        lang
        timestamp
        isPending
      }
    }
  }
`;

export const SUBMISSION_DETAILS_QUERY = `
  query leetflowSubmissionDetails($submissionId: Int!) {
    submissionDetails(submissionId: $submissionId) {
      code
      lang { name verboseName }
      timestamp
      statusDisplay
    }
  }
`;

function normalizeNumber(value) {
  const raw = String(value ?? "").trim();
  if (/^\d+$/.test(raw)) return raw;
  const leading = raw.match(/^\d+/);
  return leading ? leading[0] : "";
}

function abortError() {
  return new DOMException("Aborted", "AbortError");
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

function delay(ms, signal) {
  if (!ms) {
    throwIfAborted(signal);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function toIsoTimestamp(value) {
  if (value === undefined || value === null || value === "") return "";
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    const ms = numeric > 1e12 ? numeric : numeric * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export function pickLatestAccepted(submissions, options = {}) {
  const perLanguage = options.perLanguage !== false;
  const seen = new Set();
  const picked = [];
  for (const submission of submissions || []) {
    if (!submission || !submission.titleSlug) continue;
    if (submission.isPending) continue;
    if (String(submission.statusDisplay || "").toLowerCase() !== "accepted") continue;
    const key = perLanguage
      ? `${submission.titleSlug}::${submission.lang || ""}`
      : submission.titleSlug;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(submission);
  }
  return picked;
}

export function buildImportedProblem(submission, detail, meta, host = "leetcode.com") {
  const slug = submission?.titleSlug || meta?.slug || "";
  const site = String(host || "leetcode.com")
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "");
  const language = submission?.lang || detail?.lang?.name || "";
  return {
    number: meta?.number || "",
    title: meta?.title || submission?.title || slug,
    slug,
    url: slug ? `https://${site}/problems/${slug}/` : "",
    difficulty: meta?.difficulty || "",
    tags: Array.isArray(meta?.tags) ? meta.tags : [],
    language,
    code: detail?.code || "",
    acceptedAt: toIsoTimestamp(submission?.timestamp || detail?.timestamp),
    timeSpent: "",
    attemptsSummary: "Imported from history",
    notes: "",
    timeComplexity: "",
    spaceComplexity: ""
  };
}

export async function buildProblemCatalog(graphql, options = {}) {
  const signal = options.signal;
  const catalog = new Map();
  let skip = 0;
  let total = Infinity;
  let page = 0;
  while (skip < total && page < MAX_CATALOG_PAGES) {
    throwIfAborted(signal);
    const data = await graphql(CATALOG_QUERY, {
      categorySlug: "",
      limit: CATALOG_PAGE_SIZE,
      skip,
      filters: {}
    });
    const list = data?.problemsetQuestionList;
    if (!list || !Array.isArray(list.questions) || list.questions.length === 0) break;
    total = Number(list.total) || 0;
    for (const question of list.questions) {
      if (!question?.titleSlug) continue;
      catalog.set(question.titleSlug, {
        number: normalizeNumber(question.frontendQuestionId),
        title: question.title || "",
        difficulty: question.difficulty || "",
        tags: (question.topicTags || []).map((tag) => tag?.name).filter(Boolean)
      });
    }
    skip += CATALOG_PAGE_SIZE;
    page += 1;
  }
  return catalog;
}

export async function fetchSubmissionPages(graphql, options = {}) {
  const signal = options.signal;
  const onPage = options.onPage;
  const submissions = [];
  let offset = 0;
  let lastKey = null;
  let hasNext = true;
  let page = 0;
  while (hasNext && page < MAX_SUBMISSION_PAGES) {
    throwIfAborted(signal);
    const data = await graphql(SUBMISSION_LIST_QUERY, {
      offset,
      limit: PAGE_SIZE,
      lastKey,
      questionSlug: null
    });
    const list = data?.submissionList;
    if (!list) break;
    const batch = Array.isArray(list.submissions) ? list.submissions : [];
    submissions.push(...batch);
    if (typeof onPage === "function") onPage(submissions.length, list);
    hasNext = Boolean(list.hasNext) && batch.length > 0;
    lastKey = list.lastKey ?? lastKey;
    offset += PAGE_SIZE;
    page += 1;
  }
  return submissions;
}

export async function fetchSubmissionDetail(graphql, submissionId, options = {}) {
  const id = Number(submissionId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error("This submission has no usable id.");
  }
  throwIfAborted(options.signal);
  const data = await graphql(SUBMISSION_DETAILS_QUERY, { submissionId: id });
  return data?.submissionDetails || null;
}

export async function runBackfill(options = {}) {
  const graphql = options.graphql;
  if (typeof graphql !== "function") {
    throw new Error("A GraphQL client is required to import history.");
  }
  const signal = options.signal;
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : () => {};
  const maxItems = Number.isFinite(options.maxItems) ? Math.max(0, options.maxItems) : DEFAULT_MAX_ITEMS;
  const perLanguage = options.perLanguage !== false;
  const host = options.host || "leetcode.com";
  const pacingMs = Number.isFinite(options.pacingMs)
    ? Math.max(0, options.pacingMs)
    : String(host).includes("leetcode.cn")
      ? 10000
      : 450;

  onProgress({ phase: "auth", message: "Checking your LeetCode session…" });
  const status = await graphql(USER_STATUS_QUERY, {});
  if (!status?.userStatus?.isSignedIn) {
    throw new Error("Please sign in to LeetCode before importing your history.");
  }

  onProgress({ phase: "catalog", message: "Loading problem catalog…" });
  let catalog = new Map();
  try {
    catalog = await buildProblemCatalog(graphql, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    catalog = new Map();
  }

  onProgress({ phase: "submissions", message: "Scanning your submissions…" });
  const submissions = await fetchSubmissionPages(graphql, {
    signal,
    onPage: (count) =>
      onProgress({
        phase: "submissions",
        done: count,
        message: `Scanning your submissions… ${count} found`
      })
  });

  const targets = pickLatestAccepted(submissions, { perLanguage }).slice(0, maxItems);
  const total = targets.length;
  const problems = [];
  const errors = [];

  for (let index = 0; index < targets.length; index += 1) {
    throwIfAborted(signal);
    const submission = targets[index];
    onProgress({
      phase: "details",
      done: index,
      total,
      message: `Fetching solution code ${index + 1}/${total}…`
    });
    try {
      const detail = await fetchSubmissionDetail(graphql, submission.id, { signal });
      const problem = buildImportedProblem(submission, detail, catalog.get(submission.titleSlug), host);
      if (!problem.code) {
        errors.push(`${submission.titleSlug}: no code was returned for this submission.`);
      } else {
        problems.push(problem);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      errors.push(`${submission.titleSlug || "unknown"}: ${error?.message || String(error)}`);
    }
    if (index < targets.length - 1) await delay(pacingMs, signal);
  }

  onProgress({
    phase: "done",
    done: total,
    total,
    message: `Prepared ${problems.length} of ${total} solutions.`
  });

  return { problems, skipped: errors.length, errors, total, username: status.userStatus.username || "" };
}
