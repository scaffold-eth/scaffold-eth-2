// Block Explorer: the transaction list with pagination, a transaction's page (by search and by
// click), a contract's page with all its tabs, and an account's page. What each page shows is
// compared with what JSON-RPC reports for the same chain.

import type { Browser } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";
import { expect } from "e2e";
import { visibleTransactionRows } from "../lib/page.ts";
import { formatEth4, type RpcTransaction, shorten } from "../lib/rpc.ts";
import { BURNER, contract, GREETINGS, literal, rpc, test } from "./fixtures.ts";

const PAGE_SIZE = 20;
/** Enough transactions for a second page that is not full. */
const TRANSACTIONS_FOR_PAGINATION = 25;

const TABS = ["Transactions", "Code", "Storage", "Logs"];

/**
 * Searching for an address logs one console error, which Next.js also keeps in its overlay on that
 * address page. A test with this tag may log it once (see `EXPECTED_CONSOLE_ERRORS` in
 * ../lib/checks.ts), and tells the overlay check of its search with `expectLookupIssue`.
 */
const ADDRESS_SEARCH = { tags: ["address-search"] };

const search = async (screen: Screen, query: string) => {
  await screen.getByPlaceholder("Search by hash or address").fill(query);
  await screen.getByRole("button", "Search").tap();
};

/** Every transaction on the chain, newest first, and those among them that were sent to YourContract. */
const onChain = async () => {
  const transactions = await rpc.transactions();
  return { transactions, writes: transactions.filter(tx => tx.to?.toLowerCase() === contract.toLowerCase()) };
};

/**
 * Waits until the table shows exactly the transactions `expected`: one row for each, in that order,
 * compared by their full hash. Only rows and links a user can see count, so a row that is hidden,
 * or one without a transaction, fails it. Returns the text of each row.
 */
const expectTransactions = async (browser: Browser, expected: RpcTransaction[], what: string) => {
  const rows = () => browser.evaluate(visibleTransactionRows);
  await expect
    .poll(async () => (await rows()).map(row => row.hash), { message: `Expected the table to list ${what}` })
    .toEqual(expected.map(tx => tx.hash));
  return (await rows()).map(row => row.text);
};

const expectTexts = async (locator: Locator, texts: string[]) => {
  for (const text of texts) await expect(locator).toContainText(text, { ignoreCase: true });
};

// Tests in one inner group continue on one page, so a failure skips the rest of that group only.
// Every other test opens the block explorer afresh and reads the chain itself.
test.describe("explorer", { session: BURNER }, () => {
  test.describe("transactions", { serial: true }, () => {
    test("list", async ({ app, screen, browser, shot }) => {
      const { transactions, writes } = await onChain();
      expect(writes, "the transactions sent to YourContract").toHaveLength(GREETINGS.length);

      await app.open("/");
      await screen.getByRole("link", "Block Explorer").last().tap();
      await expect(browser).toHaveURL("/blockexplorer");
      const rows = await expectTransactions(browser, transactions, "every transaction on the chain, newest first");
      expect(
        rows.filter(row => row.includes("(Contract Creation)")),
        "the rows marked (Contract Creation)",
      ).not.toHaveLength(0);
      expect(
        rows.filter(row => row.includes("setGreeting")),
        "the rows naming setGreeting",
      ).toHaveLength(writes.length);
      await shot("explorer-list");
    });

    test("transaction-by-search", async ({ screen, browser, burner, shot }) => {
      const [latestWrite] = (await onChain()).writes;
      const sender = await burner();
      await search(screen, latestWrite.hash);
      await expect(browser).toHaveURL(`/blockexplorer/transaction/${latestWrite.hash}`);
      await expectTexts(screen.getByRole("main"), [
        "Transaction Details",
        latestWrite.hash,
        "setGreeting",
        GREETINGS.at(-1)!,
        sender,
        contract,
      ]);
      await shot("explorer-transaction");
    });

    test("transaction-by-click", async ({ screen, browser }) => {
      const { transactions, writes } = await onChain();
      const firstWrite = writes.at(-1)!;
      await screen.getByRole("button", "Back").tap();
      await expectTransactions(browser, transactions, "every transaction again after going back");
      await screen.getByRole("link", shorten(firstWrite.hash)).tap();
      await expect(browser).toHaveURL(`/blockexplorer/transaction/${firstWrite.hash}`);
      await expectTexts(screen.getByRole("main"), ["Transaction Details", firstWrite.hash, GREETINGS[0]]);
    });
  });

  test.describe("contract", { serial: true }, () => {
    test("contract-page", ADDRESS_SEARCH, async ({ app, screen, browser, shot, expectLookupIssue }) => {
      const { writes } = await onChain();
      await app.open("/blockexplorer");
      await search(screen, contract);
      await expect(browser).toHaveURL(`/blockexplorer/address/${contract}`, { ignoreCase: true });
      await expectLookupIssue(contract);
      await expect(screen.getByRole("tab")).toHaveText(TABS);
      const rows = await expectTransactions(browser, writes, "the transactions sent to the contract, newest first");
      for (const row of rows) expect(row).toContain("setGreeting");
      await shot("explorer-contract");
    });

    test("contract-code", async ({ screen, browser, shot }) => {
      await screen.getByRole("tab", "Code").tap();
      // Two blocks a user can see, Bytecode and Opcodes. One that is hidden is not counted.
      const blocks = browser.locator("main code >> visible=true");
      await expect(blocks, "the Bytecode and Opcodes blocks on screen").toHaveText([/.{100}/, /.{100}/]);
      const [bytecode, opcodes] = await blocks.allTextContents();
      // The tab shows the bytecode the compiler produced to create the contract, read from the
      // build's artifacts. That is not what eth_getCode returns: the chain stores the code the
      // creation left behind, with the constructor gone and immutables filled in. What the chain
      // does hold of the creation bytecode is the input of the transaction that created the
      // contract: the bytecode, then the constructor's arguments in words of 32 bytes.
      expect(await rpc.hasCode(contract), `whether eth_getCode reports code at ${contract}`).toBe(true);
      const creation = await rpc.creationOf(contract, (await onChain()).transactions);
      expect(creation, `the transaction that created a contract at ${contract}`).toBeDefined();
      const shown = `0x${bytecode.replace(/\s+/g, "").replace(/^0x/i, "")}`.toLowerCase();
      const sent = creation!.input.toLowerCase();
      expect(
        sent.startsWith(shown) && (sent.length - shown.length) % 64 === 0,
        `The Bytecode block does not show the bytecode that created the contract: it shows ${shown.length} characters ` +
          `starting ${shown.slice(0, 22)}, the creating transaction sent ${sent.length} starting ${sent.slice(0, 22)}`,
      ).toBe(true);
      expect(opcodes, "the Opcodes block").toMatch(/\bPUSH\d/);
      await shot("explorer-contract-code");
    });

    test("contract-storage", async ({ screen, shot }) => {
      await screen.getByRole("tab", "Storage").tap();
      const slot0 = await rpc.storageAt(contract, 0);
      await expect(screen.getByRole("main")).toContainText(`Storage Slot 0: ${slot0}`);
      await shot("explorer-contract-storage");
    });

    test("contract-logs", async ({ screen, shot }) => {
      await screen.getByRole("tab", "Logs").tap();
      const logs = await rpc.logs(contract);
      expect(logs, "the events YourContract emitted").toHaveLength((await onChain()).writes.length);
      // Every log is shown once, and each is a GreetingChange, whose signature is the first topic.
      const occurrences = async (text: string) =>
        ((await screen.getByRole("main").textContent()) ?? "").split(text).length - 1;
      await expect
        .poll(async () => [await occurrences("Log:"), await occurrences(logs[0].topics[0])])
        .toEqual([logs.length, logs.length]);
      await shot("explorer-contract-logs");
    });
  });

  test("account-page", ADDRESS_SEARCH, async ({ app, screen, browser, burner, shot, expectLookupIssue }) => {
    const { transactions } = await onChain();
    await app.open("/blockexplorer");
    const address = await burner();
    await search(screen, address);
    await expect(browser).toHaveURL(`/blockexplorer/address/${address}`, { ignoreCase: true });
    await expectLookupIssue(address);
    const balance = formatEth4(await rpc.balance(address));
    await expect(screen.getByRole("main")).toContainText(new RegExp(String.raw`Balance:\s*${literal(balance)}\s*ETH`));
    const own = transactions.filter(tx =>
      [tx.from, tx.to].some(party => party?.toLowerCase() === address.toLowerCase()),
    );
    await expectTransactions(browser, own, "the transactions from or to the burner, newest first");
    await expect(screen.getByRole("tab"), "the tabs on an account's page").toHaveCount(0);
    await shot("explorer-account");
  });

  // The last test of the journey: it adds transactions to the chain, which the tests above count.
  test("pagination", async ({ app, screen, browser, shot }) => {
    await rpc.fillTransactionsTo(TRANSACTIONS_FOR_PAGINATION);
    const all = (await onChain()).transactions;
    expect(new Set(all.map(tx => tx.hash)).size, "the number of distinct transactions on the chain").toBe(
      TRANSACTIONS_FOR_PAGINATION,
    );
    const [firstPage, secondPage] = [all.slice(0, PAGE_SIZE), all.slice(PAGE_SIZE)];
    const [previous, next] = [screen.getByRole("button", "Previous page"), screen.getByRole("button", "Next page")];

    // Each page lists its own slice of the chain's transactions, newest first, so together the two
    // pages show every transaction once.
    await app.open("/blockexplorer");
    await expectTransactions(browser, firstPage, `the ${PAGE_SIZE} newest transactions on page 1`);
    await expect(screen.getByText("Page 1")).toBeVisible();
    await expect(previous).toBeDisabled();
    await expect(next).toBeEnabled();

    await next.tap();
    await expectTransactions(browser, secondPage, `the ${secondPage.length} oldest transactions on page 2`);
    await expect(screen.getByText("Page 2")).toBeVisible();
    await expect(previous).toBeEnabled();
    await expect(next).toBeDisabled();
    await shot("explorer-page-2");

    await previous.tap();
    await expectTransactions(browser, firstPage, `the ${PAGE_SIZE} newest transactions back on page 1`);
    await expect(screen.getByText("Page 1")).toBeVisible();
  });
});
