"use client";

import { useState, useEffect, useRef } from "react";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { GlobalSearch } from "./global-search";
import { useSessionUser } from "./session-context";
import { useRouter, usePathname } from "next/navigation";
import {
  Bell,
  User,
  CalendarDays,
  Menu,
  QrCode,
  ChevronUp,
  Receipt,
} from "lucide-react";
import {
  SubscriptionPixQRCode,
  useSubscriptionCycle,
} from "@/components/pix/subscription-pix";
import {
  SYSTEM_SUBSCRIPTION,
  describeDue,
  type SubscriptionCycle,
} from "@/lib/subscription";
import { formatBRL } from "@/lib/format";

interface HeaderProps {
  userName: string;
  onOpenMobileMenu?: () => void;
}


function formatToday(): string {
  return new Date().toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function Header({ userName, onOpenMobileMenu }: HeaderProps): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const user = useSessionUser();
  const section = ({ pendencias: "Pendências", catalogo: "Catálogo", estoque: "Estoque", vendas: "Vendas", financeiro: "Financeiro", clientes: "Clientes", compras: "Compras", configuracoes: "Configurações", crm: "Relacionamento", relatorios: "Relatórios", logistica: "Logística", "notas-fiscais": "Entradas" } as Record<string, string>)[pathname.split("/")[2]] ?? "Visão geral";
  const [mounted, setMounted] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  // Fecha o painel ao clicar fora
  useEffect(() => {
    if (!notifOpen) return;
    function onClickOutside(e: MouseEvent): void {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [notifOpen]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  const subscriptionCycle = useSubscriptionCycle();


  return (
    <header className="sticky top-0 z-30 border-b border-gray-200/50 bg-white/70 backdrop-blur-lg print:hidden">
      <div className="flex h-16 items-center justify-between px-3 sm:h-[72px] sm:px-6 md:px-8">
        {/* Left — Hamburguer (mobile) + Greeting */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gray-100/80 text-gray-600 transition hover:bg-white hover:text-brand-600 hover:shadow-sm lg:hidden"
            aria-label="Abrir menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 flex-col">
            <h2 className="truncate text-[14px] font-bold tracking-tight text-gray-900 sm:text-[16px] sm:h-6">
              {section}
            </h2>
            <div className="mt-0.5 hidden items-center gap-1.5 text-[12.5px] font-medium text-gray-500 sm:flex sm:h-5">
              <CalendarDays className="h-3.5 w-3.5 text-brand-500" />
              <span className="capitalize">{user.locationName ?? "DonnaTicy"} · {mounted ? formatToday() : "Gestão da operação"}</span>
            </div>
          </div>
        </div>

        {/* Right — Search + Actions */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-4">
          <GlobalSearch />

          {subscriptionCycle?.shouldNotify && <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setNotifOpen(v => !v)}
              className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gray-100/80 text-gray-500 transition-all duration-200 hover:bg-white hover:text-brand-600 hover:shadow-sm"
              aria-label="Notificação de mensalidade"
              aria-expanded={notifOpen}
            >
              <Bell className="h-5 w-5" />
            </button>

            {notifOpen ? (
              <div className="absolute right-0 top-12 z-50 w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-gray-200/80 bg-white shadow-xl">
                <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
                  <span className="text-[13px] font-bold text-gray-900">Notificações</span>
                </div>

                <div className="max-h-96 overflow-y-auto">
                  <SubscriptionNotificationItem cycle={subscriptionCycle} />

                </div>
              </div>
            ) : null}
          </div>}

          <div className="hidden h-7 w-px bg-gray-200/80 sm:mx-1 sm:block" />

          <button
            type="button"
            aria-label="Minha conta"
            onClick={() => router.push("/dashboard/configuracoes/conta")}
            className="flex items-center gap-2 rounded-xl border border-transparent p-1.5 transition-all hover:bg-gray-50 hover:border-gray-100 sm:gap-3 sm:pr-3"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-linear-to-br from-brand-500 to-brand-700 shadow-sm shadow-brand-500/20">
              <User className="h-4 w-4 text-white" />
            </div>
            <span className="hidden text-[13.5px] font-semibold text-gray-700 sm:block">{userName}</span>
          </button>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

/**
 * Cobrança da mensalidade dentro do painel de notificações: mostra a despesa e,
 * logo abaixo, o QR Code Pix já com o valor e a competência preenchidos.
 */
function SubscriptionNotificationItem({
  cycle,
}: {
  cycle: SubscriptionCycle;
}): React.JSX.Element {
  const [showPix, setShowPix] = useState(false);

  return (
    <div className="border-b border-gray-50 px-4 py-3">
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
            cycle.isOverdue ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-600"
          }`}
        >
          <Receipt className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-semibold text-gray-800">
            {SYSTEM_SUBSCRIPTION.description}
          </p>
          <p className="text-[12px] text-gray-500">
            {formatBRL(SYSTEM_SUBSCRIPTION.amount)}
          </p>
          <p
            className={`text-[11px] font-bold ${
              cycle.isOverdue ? "text-red-600" : "text-amber-600"
            }`}
          >
            {describeDue(cycle)}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setShowPix((v) => !v)}
        className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-[12px] font-semibold text-gray-700 transition hover:bg-gray-50"
      >
        {showPix ? (
          <>
            <ChevronUp className="h-3.5 w-3.5" /> Ocultar QR Code
          </>
        ) : (
          <>
            <QrCode className="h-3.5 w-3.5" /> Pagar com Pix
          </>
        )}
      </button>

      {showPix ? (
        <div className="mt-2">
          <SubscriptionPixQRCode cycle={cycle} size={180} />
        </div>
      ) : null}
    </div>
  );
}
