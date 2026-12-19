#![no_std]
//! is_above adapted for SEP-40 fixed-point prices, inclusive limit and max age.
#[path = "../../reflector_types.rs"]
mod types;
use soroban_sdk::{contract, contractclient, contractimpl, symbol_short, Address, Env};
use types::{Asset, PriceData};

#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals() -> u32;
}

#[contract]
pub struct Consumer;

#[contractimpl]
impl Consumer {
    pub fn eligible(env: Env, oracle: Address, threshold: i128, max_age: u64) -> bool {
        let feed = OracleClient::new(&env, &oracle);
        if feed.decimals() != 14 {
            return false;
        }
        let Some(quote) = feed.lastprice(&Asset::Other(symbol_short!("BTC"))) else {
            return false;
        };
        let now = env.ledger().timestamp();
        quote.timestamp <= now && now - quote.timestamp <= max_age && quote.price >= threshold
    }
}
