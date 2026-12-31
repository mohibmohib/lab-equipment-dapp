# Lab Equipment Lending

A static HTML, CSS, and JavaScript dApp for borrowing lab equipment. The frontend uses MetaMask and the existing **Sepolia testnet** deployment configured in `script.js`. The Solidity source and Remix artifacts are kept in the local workspace.

Roll number **245370** gives a deposit of **0.080 ETH** and a loan period of **3 minutes**. The contract charges **0.008 ETH** for each started minute past the deadline, up to the full deposit. The time of the student's on-chain return request determines the fee.

## Run the dApp

1. From this folder run `python -m http.server 8000` and open `http://localhost:8000` in a browser with MetaMask or another injected Ethereum wallet. The page loads a pinned copy of ethers.js from a CDN.
2. Select **Connect wallet**. The dashboard loads the configured Sepolia deployment. If your wallet is on another network, select **Switch network**.
3. As admin, add an item. Switch to a funded test account, borrow the item, and request its return. Switch back to the admin and confirm the return. The student can withdraw the refund, and the admin can withdraw collected late fees.

## Deploy on Netlify

Import the GitHub repository in Netlify, select branch `main`, and set the publish directory to `.`. Leave the base directory and build command blank. The three frontend files live at the repository root. [Netlify deployment guide](https://docs.netlify.com/start/quickstarts/deploy-from-repository/)

To point the frontend at another deployment, update `CONTRACT_ADDRESS` at the top of `script.js`. If the deployment is on a different network, update `CHAIN_ID`, `NETWORK_NAME`, and `EXPLORER_URL` as well.

## Contract decisions

- The contract credits each student's refund for individual withdrawal. This keeps confirmation independent of the number of borrowers and of whether a recipient can accept a transfer.
- The app identifies borrowers by wallet address. Names and CNICs are excluded because public blockchain records are permanent and may expose personal information.
- The admin can rename an item to correct its current name. The correction creates a new on-chain event, and earlier transaction data remains visible. This history supports auditing and can also expose wallet activity.
- After borrowing, expand **Transaction details** under **Activity** to view the hash, block, gas used, value, input data, decoded function selector, and event log. The activity list shows transactions from the current visit.
