import ImportWorkspace from "@/components/imports/import-workspace";
export default async function ImportPage({searchParams}:{searchParams:Promise<{job?:string;formato?:string}>}){
 const q=await searchParams;return <ImportWorkspace key={q.job??"upload"} initialId={q.job} sheet={q.formato==="xlsx"}/>;
}