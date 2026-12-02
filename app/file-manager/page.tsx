import { Metadata } from "next";
import { FileManagerView } from "./components/FileManagerView";

export const metadata: Metadata = {
  title: "File Manager | JunLink Admin",
  description:
    "Browse, search, and organize store media and customer profile folders.",
};

export default function AdminFileManagerPage() {
  return <FileManagerView />;
}
