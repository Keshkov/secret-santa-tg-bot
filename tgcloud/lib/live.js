import {api,kv,tasks} from "sdk";
import {makeRouter} from "./router.js";
export const bot=makeRouter({api,kv,enqueue:(...args)=>tasks.enqueue(...args)});