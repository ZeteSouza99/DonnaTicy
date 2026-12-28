import { PageHeader } from "@/components/ui/page-header";
import { OnlineProducts } from "@/components/online-store/online-products";
import { PrinterConnection } from "@/components/online-store/printer-connection";
import { STORE_DEMO } from "@/services/demo-store";
import { StoreSettings } from "@/components/online-store/store-settings";

export default function OnlineStorePage(): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PageHeader title="Loja online" description="Escolha as peças, envie as fotos e defina como a loja recebe."
        actions={<a className="btn-secondary" href="/loja" target="_blank" rel="noreferrer">Ver a loja</a>} />
      {STORE_DEMO && <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">O site está mostrando a demonstração, com peças de exemplo e compra simulada. O que você configurar aqui fica salvo e aparece quando a demonstração for desligada.</p>}
      <StoreSettings />
      <PrinterConnection />
      <OnlineProducts />
    </div>
  );
}
