"use server";

import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { isNumberObject } from "util/types";

export type TransferInput = {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
};

// Внутрішній P2P-переказ між рахунками.
// Цей код зараз у проді. Він "працює" на демо, але вже були скарги
// від користувачів і кілька дивних балансів у базі.
export async function transferMoney(input: TransferInput) {
  const { fromAccountId, toAccountId, amount } = input;

  const session = await auth();
  if (!session || !session.userId) {
    throw new Error("Unauthorized: Please log in to transfer money");
  }

  if (fromAccountId === toAccountId) {
    throw new Error("Cannot transfer money to the same account");
  }

  if (typeof amount !== "number" || Number.isNaN(amount) || !Number.isFinite(amount) || amount <= 0) {
    throw new Error("Invalid transfer amount");
  }

  // const from = await prisma.account.findUnique({ where: { id: fromAccountId } });
  const from = await prisma.account.findFirst({ where: { 
    id: fromAccountId,
    userId: session.userId
  } });

  const to = await prisma.account.findUnique({ where: { id: toAccountId } });

  if (!from || !to) {
    throw new Error("Account not found");
  }

  if (from.currency !== to.currency) {
    throw new Error(`Currency mismatch: cannot transfer ${from.currency} to ${to.currency} account`);
  }

  if(from.balance < amount) throw new Error("Not enough funds");

  let isDbTransactionSuccess = false;

  try {
    await prisma.$transaction([
      prisma.account.update({
        where: { 
          id: fromAccountId,
          balance: { gte: amount } // gte = Greater Than or Equal (>=)
        },
        data: { balance: { decrement: amount } },
    }),

      prisma.account.update({
        where: { id: toAccountId },
        data: { balance: { increment: amount } },
      }),

      prisma.transfer.create({
        data: { fromAccountId, toAccountId, amount },
      })
    ])


    isDbTransactionSuccess = true
  } catch (e) {
    console.log("Transfer failed", input, e);
    return { success: false };
  }

  try {
    revalidatePath("/");
  } catch (e) {
    console.warn("revalidatePath failed: ", e);
  }

  return { success: isDbTransactionSuccess };
}
