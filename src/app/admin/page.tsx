"use client";

import Link from "next/link";
import { AdminPanel } from "@/components/AdminPanel";
import { Page, TopNav } from "@/components/ui";

export default function AdminPage() {
  return (
    <>
      <TopNav
        tab="Админ-панель"
        icon="gear"
        crumbs={[
          { label: "Настройки", href: "/settings" },
          { label: "Админ-панель" },
        ]}
      />
      <Page narrow>
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-[26px] leading-tight font-normal text-bright">Админ-панель</h1>
          <Link href="/settings" className="text-sm text-accent hover:underline">
            ← Вернуться в настройки
          </Link>
        </div>
        <AdminPanel />
      </Page>
    </>
  );
}
