export interface OrganizationSummary {
  identifier: string;
  name: string;
}

export interface ProjectSummary {
  project_id?: string;
  identifier: string;
  name: string;
  description: string;
}

export type VersionType = "live" | "baseline";

export interface VersionSummary {
  version_id?: string | null;
  identifier: string;
  name: string;
  description: string;
  type: VersionType;
}

export interface ContextContents {
  system_definitions: ContextNamedItem[];
  specifications: ContextNamedItem[];
  traceability: {
    available: boolean;
    relationship_count: number;
  };
  architecture: Availability;
  constraints: Availability;
  glossary: Availability;
}

export interface ContextNamedItem {
  identifier: string;
  name: string;
}

export interface Availability {
  available: boolean;
}

export interface ContextExportSelection {
  system_definitions?: string[];
  specifications?: string[];
  include_traceability?: boolean;
  include_architecture?: boolean;
  include_constraints?: boolean;
  include_glossary?: boolean;
  include_ai_summaries?: boolean;
}

export interface ContextExportRequest {
  project_identifier: string;
  version_identifier: string;
  selection: ContextExportSelection;
  format: "zip" | "markdown";
  markdown_scope?: "all" | "specifications" | "system-definition";
  markdown_filename?: string;
}

export interface PackageManifest {
  export_format?: string;
  primary_file?: string;
  companion_directory?: string;
  schema_version: string;
  export_layout?: "hierarchy_documents" | string;
  hierarchy_count?: number;
  system_definition_hierarchy_count?: number;
  relation_count?: number;
  project: {
    identifier: string;
    name: string;
  };
  version: {
    identifier: string;
    type: string;
  };
  generated_at: string;
  contents: Record<string, boolean>;
}
