import { PrismaClient } from "@prisma/client";
import { transferMoney } from "../src/app/actions/transfer";

const prisma = new PrismaClient();

// Скрипт відтворення багів.
//
// Кожен сценарій: скидає БД до стартового стану, виконує переказ, який до
// фіксу псував баланси (або проходив, хоча не мав), і показує баланси до/після
// + результат виклику. Запускати: npm run repro
//
// Залогінений користувач (src/lib/auth.ts) завжди user-1 (Alice, acc-alice).

async function reset() {
  await prisma.transfer.deleteMany();
  await prisma.account.deleteMany();
  await prisma.account.createMany({
    data: [
      { id: "acc-alice", userId: "user-1", ownerName: "Alice", balance: 1000, currency: "USD" },
      { id: "acc-bob", userId: "user-2", ownerName: "Bob", balance: 500, currency: "USD" },
      { id: "acc-carol", userId: "user-3", ownerName: "Carol", balance: 0, currency: "EUR" },
    ],
  });
}

async function balances() {
  const accs = await prisma.account.findMany({ orderBy: { ownerName: "asc" } });
  return Object.fromEntries(accs.map((a) => [a.ownerName, a.balance]));
}

async function run(name: string, expectation: string, fn: () => Promise<void>) {
  await reset();
  console.log(`\n=== ${name} ===`);
  console.log("Очікування:", expectation);
  console.log("Баланси до:", await balances());
  try {
    await fn();
  } catch (e) {
    console.log("Кинута помилка:", (e as Error).message);
  }
  console.log("Баланси після:", await balances());
}

async function main() {
  // 1. Недостатність коштів — переказ більше, ніж є на рахунку.
  await run(
    "Недостатність коштів",
    "переказ має впасти з помилкою, баланс Alice не має піти в мінус",
    async () => {
      const res = await transferMoney({
        fromAccountId: "acc-alice",
        toAccountId: "acc-bob",
        amount: 999999,
      });
      console.log("Результат:", res);
    }
  );

  // 2. Переказ самому собі.
  await run(
    "Переказ на той самий рахунок",
    "переказ має впасти з помилкою, баланс Alice не змінюється",
    async () => {
      const res = await transferMoney({
        fromAccountId: "acc-alice",
        toAccountId: "acc-alice",
        amount: 100,
      });
      console.log("Результат:", res);
    }
  );

  // 3. Невалідна сума (від'ємна / NaN).
  await run(
    "Невалідна сума переказу",
    "переказ має впасти з помилкою для від'ємної суми",
    async () => {
      const res = await transferMoney({
        fromAccountId: "acc-alice",
        toAccountId: "acc-bob",
        amount: -100,
      });
      console.log("Результат:", res);
    }
  );

  // 4. Різні валюти (USD -> EUR) без конвертації.
  await run(
    "Змішування валют",
    "переказ USD -> EUR без конвертації має впасти з помилкою",
    async () => {
      const res = await transferMoney({
        fromAccountId: "acc-alice",
        toAccountId: "acc-carol",
        amount: 100,
      });
      console.log("Результат:", res);
    }
  );

  // 5. Авторизація — спроба переказати з чужого рахунку.
  await run(
    "Переказ з чужого рахунку",
    "переказ з acc-bob від імені Alice має впасти з помилкою 'Account not found'",
    async () => {
      const res = await transferMoney({
        fromAccountId: "acc-bob",
        toAccountId: "acc-alice",
        amount: 50,
      });
      console.log("Результат:", res);
    }
  );

  // 6. Конкурентні перекази — гонка станів (lost update).
  await run(
    "Два паралельні перекази з одного рахунку",
    "обидва перекази мають застосуватись атомарно: Alice 1000 -> 800, Bob 500 -> 700 (не 900/600)",
    async () => {
      const [r1, r2] = await Promise.all([
        transferMoney({ fromAccountId: "acc-alice", toAccountId: "acc-bob", amount: 100 }),
        transferMoney({ fromAccountId: "acc-alice", toAccountId: "acc-bob", amount: 100 }),
      ]);
      console.log("Результати:", r1, r2);
    }
  );

  // 7. Успішний переказ — контроль, що коректний кейс досі працює.
  await run(
    "Успішний переказ (контрольний кейс)",
    "Alice 1000 -> 900, Bob 500 -> 600, success: true",
    async () => {
      const res = await transferMoney({
        fromAccountId: "acc-alice",
        toAccountId: "acc-bob",
        amount: 100,
      });
      console.log("Результат:", res);
    }
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
