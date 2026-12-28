import { PageHeader } from "@/components/ui/page-header";
import { OnlineProducts } from "@/components/online-store/online-products";
import { PrinterConnection } from "@/components/online-store/printer-connection";
import { StoreSettings } from "@/components/online-store/store-settings";

export default function OnlineStorePage(): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PageHeader title="Loja online" description="Escolha as peças, envie as fotos e defina como a loja recebe."
        actions={<a className="btn-secondary" href="/loja" target="_blank" rel="noreferrer">Ver a loja</a>} />
      <StoreSettings />
      <PrinterConnection />
      <OnlineProducts />
    </div>
  );
}
