import {expect, it} from "vitest";
import {createLabStore,buildAnalysisSession} from "../../../src/app/session";
import {readSession} from "../../../src/app/projectTransfer";
const sample=buildAnalysisSession(createLabStore(0,"Original").getState(),null,undefined);
it("accepts only matching source metadata and downgrades provenance",()=>{
 expect(readSession(sample,sample.source).evidence.engine).toContain("unverified");
 expect(()=>readSession(sample,{...sample.source,id:"synthetic:1"})).toThrow();
});
it("rejects malformed or oversized imported geometry before replay",()=>{
 expect(()=>readSession({},sample.source)).toThrow();
 expect(()=>readSession({...sample,calibration:{...sample.calibration,points:Array(129).fill([0,0,1,1])}},sample.source)).toThrow();
});
