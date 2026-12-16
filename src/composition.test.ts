import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeComposition, readComposition } from "./composition.js";

const manifest = { project:{identifier:"project"},version:{identifier:"saved"},contents:{architecture_allocation:true} };
const header = { schema_version:"1",project:"project",version:"saved" };
const elements = [
  {id:"logic",title:"Control",function_ids:["FUNC-2","FUNC-1"]},
  {id:"driver",title:"Output",function_ids:["FUNC-2"]},
];

describe("recorded composition", () => {
  it("uses exact snapshot identity and distinct placement provenance", () => {
    expect(() => decodeComposition({...header,version:"live",elements},manifest,"architecture_allocation")).toThrow(/selected snapshot/);
    const placements=[{id:"placement",item_id:"canonical",reference_id:"REQ-1",source_specification_id:"source",target_specification_id:"target",source_specification_title:"System",source_hierarchy_id:"source-entry"}];
    expect(decodeComposition({...header,placements},manifest,"specification_reuse")).toEqual([
      {id:"placement",title:"canonical",reference_id:"REQ-1",source_specification_title:"System",source_hierarchy_id:"source-entry",refs:["source","target"]},
    ]);
  });

  it("uses only recorded complete coverage and preserves ordering", async () => {
    const dir = await fs.mkdtemp(join(await fs.realpath(tmpdir()),"ellygent-composition-"));
    try {
      const file=join(dir,"architecture-allocation.json");
      expect(await readComposition(dir,manifest,"specification_reuse")).toEqual({state:"not_captured"});
      await fs.writeFile(file,JSON.stringify({...header,elements}));
      expect(await readComposition(dir,manifest,"architecture_allocation")).toMatchObject({state:"captured",rows:[{refs:["FUNC-2","FUNC-1"]},{refs:["FUNC-2"]}]});
      await fs.writeFile(file,JSON.stringify({...header,elements,unallocated_function_ids:["FUNC-3"]}));
      expect(await readComposition(dir,manifest,"architecture_allocation")).toMatchObject({coverage:{unallocated_function_ids:["FUNC-3"],shared_function_ids:["FUNC-2"]}});
      await fs.writeFile(file,JSON.stringify({...header,elements,unallocated_function_ids:["FUNC-2"]}));
      expect(await readComposition(dir,manifest,"architecture_allocation")).toEqual({state:"unavailable"});
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
  });
});
