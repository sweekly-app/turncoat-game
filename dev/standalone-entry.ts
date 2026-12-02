// Entry of the in-browser playable copy: the fetch shim first, then the real client.
import "./standalone-shim.ts";
import "../src/client/main.ts";
