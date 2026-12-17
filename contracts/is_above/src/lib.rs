#![no_std]

//! Small second fixture for the SoroBox private contract playground.
//! It uses signed integers and a boolean return to exercise typed discovery
//! independently of Statebox.

use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct IsAbove;

#[contractimpl]
impl IsAbove {
    pub fn is_above(_env: Env, value: i64, limit: i64) -> bool {
        value > limit
    }
}
