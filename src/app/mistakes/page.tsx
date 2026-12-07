"use client";

import { useState } from "react";
import { MistakesPanel } from "@/components/MistakesPanel";
import { Page, SectionTabs, StatusItem, TopNav } from "@/components/ui";
import { plural } from "@/lib/api";

export default function MistakesPage() {
  const [count, setCount] = useState<number | null>(null);
  const [drilling, setDrilling] = useState(false);

  return (
    <>
      <TopNav
        tab="Работа над ошибками"
        icon="target"
        crumbs={[{ label: "Повторение", href: "/review" }, { label: "Работа над ошибками" }]}
        status={
          count !== null && (
            <StatusItem icon="target">
              {count} {plural(count, "ошибка", "ошибки", "ошибок")}
            </StatusItem>
          )
        }
      />
      <Page narrow>
        {!drilling && (
          <SectionTabs
            items={[
              { href: "/review", label: "Очередь на сегодня", icon: "clock", active: false },
              { href: "/mistakes", label: "Список ошибок", icon: "target", active: true, badge: count ?? 0 },
            ]}
          />
        )}
        <h1 className="text-[26px] leading-tight font-normal text-bright">Работа над ошибками</h1>
        <p className="mt-1 mb-6 max-w-[64ch] text-muted">
          Вопросы, на которые ты ответил неверно или частично. Реши заново: верный ответ убирает ошибку из списка. Если непонятно, почему так, разбери её с репетитором.
        </p>
        <MistakesPanel onCountChange={setCount} onDrillActive={setDrilling} />
      </Page>
    </>
  );
}
