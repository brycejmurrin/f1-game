// @doc Check that the graph-parity verdict, per-track counts and exit code agree.
/** The comparator also exits 1 when a build fails. Only a complete result
 * with a matching exit code can turn a difference into a successful MCP call. */
export function completedGraphParity(out, exit) {
  if (out?.kind !== "graph_parity" || out.schemaVersion !== 1 || out.ok !== true) return false;
  const { summary, tracks, verdict } = out;
  if (!summary || !Array.isArray(tracks) || !tracks.length || summary.failed !== 0 ||
      summary.total !== tracks.length) return false;
  const different = tracks.filter((track) => track?.verdict === "different").length;
  const equal = tracks.filter((track) => track?.verdict === "equal").length;
  return summary.equal === equal && summary.different === different && equal + different === tracks.length &&
    (different > 0 ? verdict === "different" && exit === 1 : verdict === "equal" && exit === 0);
}
