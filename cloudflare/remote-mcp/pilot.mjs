import {endpoint} from "./http.mjs";
import {synthetic} from "./synthetic.mjs";

export default endpoint("workspace-mcp-staging.learnrudi.com",
  (env,user)=>user.email===env.MCP_OWNER&&!env.DB&&!env.FILES,
  (_env,_user,run)=>run(synthetic));
