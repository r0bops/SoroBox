#![no_std]
//! Mutable BTC/USD SEP-40 subset for private tests only. Anyone can inject a quote.
#[path = "../../reflector_types.rs"]
mod types;
use soroban_sdk::{contract, contractimpl, symbol_short, Env};
use types::{Asset, PriceData};

#[contract]
pub struct Oracle;

#[contractimpl]
impl Oracle {
    pub fn decimals() -> u32 {
        14
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(s) if s == symbol_short!("BTC") => env.storage().instance().get(&s),
            _ => None,
        }
    }

    pub fn put(env: Env, price: i128, timestamp: u64) {
        assert!(price > 0);
        env.storage()
            .instance()
            .set(&symbol_short!("BTC"), &PriceData { price, timestamp });
    }

    // Rebase the observation onto the private ledger without trusting a browser clock.
    pub fn put_age(env: Env, price: i128, age: u64) {
        let timestamp = env.ledger().timestamp().checked_sub(age).unwrap();
        Self::put(env, price, timestamp);
    }
}
