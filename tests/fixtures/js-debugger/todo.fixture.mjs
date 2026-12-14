// Exercise Node's two TAP TODO directive forms and a literal marker in a test name.
import test from "node:test";

function fail() { throw Error("intentional fixture failure"); }
test("expected", { todo: true }, fail);
test("with reason", { todo: "pending fix" }, fail);
test("real # TODO in name", fail);
