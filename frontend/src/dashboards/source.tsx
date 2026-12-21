import { createContext, useContext } from "react";
import { api, ChartResult, ChartSpec, PageComponent, RecordsResult, Refinement } from "../api";

export interface RecordsOptions { columns: string[]; sort?: string | null; descending?: boolean; limit: number; offset: number }

/** Where an item gets its rows. An embedded dashboard asks for its items by name and never sends a query. */
export interface Source {
  chart: (item: PageComponent, spec: ChartSpec, filters: Refinement[]) => Promise<ChartResult>;
  records: (item: PageComponent, options: RecordsOptions, filters: Refinement[]) => Promise<RecordsResult>;
}

const SourceContext = createContext<Source>({
  chart: (item, spec, filters) => api.chart(item.dataset_id, spec, filters),
  records: (item, options, filters) => api.records(item.dataset_id, options, filters),
});

export const SourceProvider = SourceContext.Provider;
export const useSource = () => useContext(SourceContext);
