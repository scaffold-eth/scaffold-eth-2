import { expect, expectEqual } from "../lib/checks.ts";
import { textOf, visibleAttributes, visibleTexts } from "../lib/page.ts";
import { formatEth4, type RpcTransaction, shorten } from "../lib/rpc.ts";
import type { Session } from "./session.ts";

// The footer comes after <main>. The Debug Contracts page links to the explorer from the footer only.
const FOOTER = "main ~ *";

const PAGE_SIZE = 20;
const TRANSACTIONS_FOR_PAGINATION = PAGE_SIZE + 5;

const ROWS = "table tbody tr";
const TABS = ["Transactions", "Code", "Storage", "Logs"];

// The template's search bar looks an address up as a transaction hash first and logs the failure.
const ADDRESS_SEARCH_NOISE = /^Failed to fetch transaction: .*Invalid parameters were provided to the RPC method/;

const TRANSACTION_LINKS = `${ROWS} a[href*="/blockexplorer/transaction/"]`;

const hashFromHref = (href: string) => href.split("/").at(-1)!;

const search = async (session: Session, query: string) => {
  await session.browser.fill('input[placeholder="Search by hash or address"]', query);
  await session.browser.click({ role: "button", name: "Search" });
};

const searchAddress = async (session: Session, address: string, what: string) => {
  const pathname = `/blockexplorer/address/${address}`;
  session.checkConsole();
  await search(session, address);
  await session.browser.waitForUrl(what, url => url.pathname.toLowerCase() === pathname.toLowerCase());
  session.checkConsole([ADDRESS_SEARCH_NOISE]);
  session.allowOverlayOn(
    pathname,
    new RegExp(`^Console InvalidParamsRpcError.*"method":"eth_getTransactionByHash","params":\\["${address}"\\]`, "i"),
  );
};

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

export const explorer = async (session: Session) => {
  const { browser, rpc, contract } = session;
  let transactions: RpcTransaction[] = [];
  let writes: RpcTransaction[] = [];

  await session.check("explorer.list", async () => {
    transactions = await rpc.transactionsNewestFirst();
    writes = transactions.filter(tx => tx.to?.toLowerCase() === contract.toLowerCase());
    expectEqual(writes.length, session.greetings.length, "the number of transactions sent to YourContract");

    await browser.click({ role: "link", name: "Block Explorer", within: FOOTER });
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

  await session.check("explorer.transaction-by-search", async () => {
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

  await session.check("explorer.transaction-by-click", async () => {
    const firstWrite = writes.at(-1);
    expect(firstWrite, "There is no setGreeting transaction to open");
    await browser.click({ role: "button", name: "Back" });
    await waitForRows(session, transactions.length, "transactions in the list after going back");
    await browser.click({ role: "link", name: shorten(firstWrite.hash) });
    await browser.waitForUrl("the transaction's page", url => url.pathname.endsWith(`/transaction/${firstWrite.hash}`));
    await browser.waitForText(["Transaction Details", firstWrite.hash, session.greetings[0]]);
  });

  await session.check("explorer.contract-page", async () => {
    await browser.open(session.url("/blockexplorer"));
    await waitForRows(session, transactions.length, "transactions in the list");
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

  await session.check("explorer.contract-code", async () => {
    await browser.click({ role: "tab", name: "Code" });
    const code = await browser.waitFor(
      "the contract's bytecode and opcodes",
      visibleTexts,
      ["main code"],
      blocks => blocks.length === 2 && blocks.every(block => block.length > 100),
    );
    // The tab shows creation bytecode, which eth_getCode never returns. The chain keeps it only as the
    // input of the creating transaction: the bytecode, then the constructor's arguments in 32-byte words.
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

  await session.check("explorer.contract-storage", async () => {
    await browser.click({ role: "tab", name: "Storage" });
    const slot0 = await rpc.storageAt(contract, 0);
    await browser.waitForText(`Storage Slot 0: ${slot0}`);
  });
  await session.shot("explorer-contract-storage");

  await session.check("explorer.contract-logs", async () => {
    await browser.click({ role: "tab", name: "Logs" });
    const logs = await rpc.logs(contract);
    expectEqual(logs.length, writes.length, "the number of events YourContract emitted");
    expect(logs.length > 0, "There are no GreetingChange logs to verify");
    await browser.waitFor(
      `${logs.length} GreetingChange logs`,
      textOf,
      ["main"],
      text => text.split("Log:").length - 1 === logs.length && text.split(logs[0].topics[0]).length - 1 === logs.length,
    );
  });
  await session.shot("explorer-contract-logs");

  await session.check("explorer.account-page", async () => {
    await browser.open(session.url("/blockexplorer"));
    await waitForRows(session, transactions.length, "transactions in the list");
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

  await session.check("explorer.pagination", async () => {
    await rpc.fillTransactionsTo(TRANSACTIONS_FOR_PAGINATION);
    const all = await rpc.transactionsNewestFirst();
    expectEqual(all.length, TRANSACTIONS_FOR_PAGINATION, "the number of transactions on the chain");
    expectEqual(new Set(all.map(tx => tx.hash)).size, all.length, "the number of distinct transaction hashes");
    const [firstPage, secondPage] = [all.slice(0, PAGE_SIZE), all.slice(PAGE_SIZE)];
    const disabledPager = async () =>
      (await browser.evaluate(visibleAttributes, 'button[aria-label$=" page"]:disabled', "aria-label")).join();

    await browser.open(session.url("/blockexplorer"));
    await waitForTransactions(session, firstPage, `the ${PAGE_SIZE} newest transactions on page 1`);
    await browser.waitForText("Page 1");
    expectEqual(await disabledPager(), "Previous page", "the disabled pager button on page 1");

    await browser.click('button[aria-label="Next page"]');
    await waitForTransactions(session, secondPage, `the ${secondPage.length} oldest transactions on page 2`);
    await browser.waitForText("Page 2");
    expectEqual(await disabledPager(), "Next page", "the disabled pager button on page 2");
    await session.shot("explorer-page-2");

    await browser.click('button[aria-label="Previous page"]');
    await waitForTransactions(session, firstPage, `the ${PAGE_SIZE} newest transactions back on page 1`);
    await browser.waitForText("Page 1");
  });
};
