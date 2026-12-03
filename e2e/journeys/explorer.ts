// Block Explorer: the transaction list with pagination, a transaction's page (by search and by
// click), a contract's page with all its tabs, and an account's page. What each page shows is
// compared with what JSON-RPC reports for the same chain.

import { expect, expectEqual } from "../lib/checks.ts";
import { textOf, visibleAttributes, visibleDisabled, visibleTexts } from "../lib/page.ts";
import { formatEth4, type RpcTransaction, shorten } from "../lib/rpc.ts";
import type { Session } from "./session.ts";

const PAGE_SIZE = 20;
/** Enough transactions for a second page that is not full. */
const TRANSACTIONS_FOR_PAGINATION = 25;

const ROWS = "table tbody tr";
const TABS = ["Transactions", "Code", "Storage", "Logs"];

/**
 * Searching for an address logs this once: the search bar first asks the chain for a transaction
 * with that hash, and logs the failed lookup before it treats the input as an address.
 */
const ADDRESS_SEARCH_NOISE = /^Failed to fetch transaction: .*Invalid parameters were provided to the RPC method/;

const TRANSACTION_LINKS = `${ROWS} a[href*="/blockexplorer/transaction/"]`;

const hashFromHref = (href: string) => href.split("/").at(-1)!;

const search = async (session: Session, query: string) => {
  await session.browser.fill('input[placeholder="Search by hash or address"]', query);
  await session.browser.click({ role: "button", name: "Search" });
};

/**
 * Searches for an address and waits for its page. The search bar's failed transaction lookup is
 * excused for this step only: the console is checked right before it, without the allowance, and
 * right after, where one such error passes. Next.js also keeps that error in its overlay for as
 * long as the address page stays loaded, so there, and only there, the overlay may hold that one issue.
 */
const searchAddress = async (session: Session, address: string, what: string) => {
  const pathname = `/blockexplorer/address/${address}`;
  await session.checkConsole();
  await search(session, address);
  await session.browser.waitForUrl(what, url => url.pathname.toLowerCase() === pathname.toLowerCase());
  await session.checkConsole([ADDRESS_SEARCH_NOISE]);
  session.expectOverlay(
    pathname,
    new RegExp(`^Console InvalidParamsRpcError.*"method":"eth_getTransactionByHash","params":\\["${address}"\\]`, "i"),
  );
};

/** Waits until the table lists exactly the transactions `expected`, in that order, and returns its rows. */
const waitForTransactions = async (session: Session, expected: RpcTransaction[], what: string) => {
  const wanted = expected.map(tx => tx.hash).join(" ");
  await session.browser
    .waitFor(
      what,
      visibleAttributes,
      [TRANSACTION_LINKS, "href"],
      hrefs => hrefs.map(hashFromHref).join(" ") === wanted,
    )
    .catch((error: Error) => {
      throw new Error(`${error.message}\nExpected the transactions ${wanted || "(none)"}`);
    });
  return session.browser.evaluate(visibleTexts, ROWS);
};

const waitForRows = (session: Session, count: number, what: string) =>
  session.browser.waitFor(`${count} ${what}`, visibleTexts, [ROWS], rows => rows.length === count);

const openTab = async (session: Session, tab: string) => {
  await session.browser.click({ role: "tab", name: tab });
};

export const explorer = async (session: Session) => {
  const { browser, rpc, recorder, contract } = session;
  let transactions: RpcTransaction[] = [];
  let writes: RpcTransaction[] = [];

  await recorder.check("explorer.list", async () => {
    transactions = await rpc.transactions();
    writes = transactions.filter(tx => tx.to?.toLowerCase() === contract.toLowerCase());
    expectEqual(writes.length, session.greetings.length, "the number of transactions sent to YourContract");

    await browser.click({ role: "link", name: "Block Explorer" });
    await browser.waitForUrl("/blockexplorer", url => url.pathname === "/blockexplorer");
    const rows = await waitForRows(session, transactions.length, "transactions in the list");

    const hashes = await browser.evaluate(visibleAttributes, TRANSACTION_LINKS, "href");
    expectEqual(
      hashes.map(hashFromHref).join(" "),
      transactions.map(tx => tx.hash).join(" "),
      "the listed transactions, newest first",
    );
    expect(
      rows.some(row => row.includes("(Contract Creation)")),
      "No row is marked (Contract Creation)",
    );
    expectEqual(
      rows.filter(row => row.includes("setGreeting")).length,
      writes.length,
      "the number of rows naming setGreeting",
    );
  });
  await session.shot("explorer-list");

  await recorder.check("explorer.transaction-by-search", async () => {
    const [latestWrite] = writes;
    expect(latestWrite, "There is no setGreeting transaction to search for");
    await search(session, latestWrite.hash);
    await browser.waitForUrl("the transaction's page", url =>
      url.pathname.endsWith(`/transaction/${latestWrite.hash}`),
    );
    await browser.waitForText(["Transaction Details", latestWrite.hash, "setGreeting", session.greetings.at(-1)!]);
    const text = (await browser.evaluate(textOf, "main")).toLowerCase();
    expect(text.includes(session.burner.toLowerCase()), "The transaction page does not show the burner as sender");
    expect(text.includes(contract.toLowerCase()), "The transaction page does not show YourContract as receiver");
  });
  await session.shot("explorer-transaction");

  await recorder.check("explorer.transaction-by-click", async () => {
    const firstWrite = writes.at(-1);
    expect(firstWrite, "There is no setGreeting transaction to open");
    await browser.click({ role: "button", name: "Back" });
    await waitForRows(session, transactions.length, "transactions in the list after going back");
    await browser.click({ role: "link", name: shorten(firstWrite.hash) });
    await browser.waitForUrl("the transaction's page", url => url.pathname.endsWith(`/transaction/${firstWrite.hash}`));
    await browser.waitForText(["Transaction Details", firstWrite.hash, session.greetings[0]]);
  });

  await recorder.check("explorer.contract-page", async () => {
    await browser.open(session.url("/blockexplorer"));
    await searchAddress(session, contract, "the contract's page");
    await browser.waitFor(
      "the four contract tabs",
      visibleTexts,
      ['[role="tab"]'],
      tabs => tabs.join() === TABS.join(),
    );
    const rows = await waitForTransactions(session, writes, "the transactions sent to the contract, newest first");
    expect(
      rows.every(row => row.includes("setGreeting")),
      "A row on the contract's page is not a setGreeting call",
    );
  });
  await session.shot("explorer-contract");

  await recorder.check("explorer.contract-code", async () => {
    await openTab(session, "Code");
    const code = await browser.waitFor("the contract's bytecode and opcodes", visibleTexts, ["main code"], blocks => {
      return blocks.length === 2 && blocks.every(block => block.length > 100);
    });
    // The tab shows the bytecode the compiler produced to create the contract, read from the
    // build's artifacts. That is not what eth_getCode returns: the chain stores the code the
    // creation left behind, with the constructor gone and immutables filled in. What the chain
    // does hold of the creation bytecode is the input of the transaction that created the
    // contract: the bytecode, then the constructor's arguments in words of 32 bytes.
    expect(await rpc.hasCode(contract), `eth_getCode reports no code at ${contract}`);
    const creation = await rpc.creationOf(contract, transactions);
    expect(creation, `No transaction on the chain created a contract at ${contract}`);
    const shown = `0x${code[0].replace(/\s+/g, "").replace(/^0x/i, "")}`.toLowerCase();
    const sent = creation.input.toLowerCase();
    expect(
      sent.startsWith(shown) && (sent.length - shown.length) % 64 === 0,
      `The Bytecode block does not show the bytecode that created the contract: it shows ${shown.length} characters ` +
        `starting ${shown.slice(0, 22)}, the creating transaction sent ${sent.length} starting ${sent.slice(0, 22)}`,
    );
    expect(/\bPUSH\d/.test(code[1]), "The Opcodes block shows no opcodes");
  });
  await session.shot("explorer-contract-code");

  await recorder.check("explorer.contract-storage", async () => {
    await openTab(session, "Storage");
    const slot0 = await rpc.storageAt(contract, 0);
    await browser.waitForText(`Storage Slot 0: ${slot0}`);
  });
  await session.shot("explorer-contract-storage");

  await recorder.check("explorer.contract-logs", async () => {
    await openTab(session, "Logs");
    const logs = await rpc.logs(contract);
    expectEqual(logs.length, writes.length, "the number of events YourContract emitted");
    await browser.waitFor(
      `${logs.length} GreetingChange logs`,
      textOf,
      ["main"],
      text => text.split("Log:").length - 1 === logs.length && text.split(logs[0].topics[0]).length - 1 === logs.length,
    );
  });
  await session.shot("explorer-contract-logs");

  await recorder.check("explorer.account-page", async () => {
    await browser.open(session.url("/blockexplorer"));
    await searchAddress(session, session.burner, "the burner's page");
    const balance = formatEth4(await rpc.balance(session.burner));
    await browser.waitFor(`the balance ${balance} ETH`, textOf, ["main"], text =>
      new RegExp(`Balance:\\s*${balance.replace(".", "\\.")}\\s*ETH`).test(text),
    );
    const burner = session.burner.toLowerCase();
    const own = transactions.filter(tx => tx.from.toLowerCase() === burner || tx.to?.toLowerCase() === burner);
    await waitForTransactions(session, own, "the transactions from or to the burner, newest first");
    expectEqual((await browser.evaluate(visibleTexts, '[role="tab"]')).length, 0, "the number of tabs on an account");
  });
  await session.shot("explorer-account");

  await recorder.check("explorer.pagination", async () => {
    await rpc.fillTransactionsTo(TRANSACTIONS_FOR_PAGINATION);
    const all = await rpc.transactions();
    expectEqual(all.length, TRANSACTIONS_FOR_PAGINATION, "the number of transactions on the chain");
    expectEqual(new Set(all.map(tx => tx.hash)).size, all.length, "the number of distinct transaction hashes");
    const [firstPage, secondPage] = [all.slice(0, PAGE_SIZE), all.slice(PAGE_SIZE)];
    /** Whether "Previous page" and "Next page" are disabled, in that order. */
    const pager = async () => (await browser.evaluate(visibleDisabled, 'button[aria-label$=" page"]')).join();

    // Each page lists its own slice of the chain's transactions, newest first, so together the two
    // pages show every transaction once.
    await browser.open(session.url("/blockexplorer"));
    await waitForTransactions(session, firstPage, `the ${PAGE_SIZE} newest transactions on page 1`);
    await browser.waitForText("Page 1");
    expectEqual(await pager(), "true,false", "the disabled state of the previous and next buttons on page 1");

    await browser.click('button[aria-label="Next page"]');
    await waitForTransactions(session, secondPage, `the ${secondPage.length} oldest transactions on page 2`);
    await browser.waitForText("Page 2");
    expectEqual(await pager(), "false,true", "the disabled state of the previous and next buttons on page 2");
    await session.shot("explorer-page-2");

    await browser.click('button[aria-label="Previous page"]');
    await waitForTransactions(session, firstPage, `the ${PAGE_SIZE} newest transactions back on page 1`);
    await browser.waitForText("Page 1");
  });
};
