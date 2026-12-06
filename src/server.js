// Local / traditional-host entry point (npm run dev, npm start, Render, etc.).
// On Vercel the app is served through api/index.js instead — see vercel.json.
import dns from 'dns';
// Some ISPs' DNS can't resolve Atlas' mongodb+srv records; use public resolvers locally.
dns.setServers(['1.1.1.1', '8.8.8.8']);

import App from "../src/app.js"
import env from "../src/config/env.js";
import logger from "../src/utils/logger.js";
import connectDB from "../src/config/db.js";
const PORT = env.PORT || 5000;

const startServer = async () => {
    try {
        await connectDB();

        logger.info('server to DB connection done')

        App.listen(PORT, () => {
            console.log(`server is running at http://localhost:${PORT}`);

        });

    } catch (error) {
        logger.error(`Server failed to start: ${error.message}`)

        process.exit(1);
    }
}


startServer();
